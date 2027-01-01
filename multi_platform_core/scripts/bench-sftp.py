"""Run the desktop N-API transfer benchmark against two isolated loopback SFTP roots."""

import argparse
import asyncio
from contextlib import AsyncExitStack
import json
import os
from pathlib import Path
import secrets
import tempfile
import time

import asyncssh


async def forward(reader, writer, delay, mbps):
    # Every chunk gets a propagation deadline. Only wire time occupies the link,
    # so multiple requests can travel concurrently without a delay per TCP read.
    pending = asyncio.Queue(maxsize=128)

    async def receive():
        available = 0
        while True:
            data = await reader.read(128 * 1024)
            wire_time = len(data) * 8 / (mbps * 1_000_000) if mbps else 0
            available = max(available, time.perf_counter()) + wire_time
            await pending.put((available + delay, data))
            if not data:
                return

    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(receive())
            while True:
                due, data = await pending.get()
                if not data:
                    break
                left = due - time.perf_counter()
                if left > 0:
                    # time.sleep uses a high-resolution waitable timer on Windows.
                    await asyncio.to_thread(time.sleep, left)
                writer.write(data)
                await writer.drain()
    finally:
        writer.close()


async def relay(reader, writer, port, delay, mbps):
    upstream, downstream = await asyncio.open_connection("127.0.0.1", port)
    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(forward(reader, downstream, delay, mbps))
            group.create_task(forward(upstream, writer, delay, mbps))
    except* ConnectionError:
        pass


async def run(args):
    password = secrets.token_urlsafe(32)

    class Server(asyncssh.SSHServer):
        def password_auth_supported(self):
            return True

        def validate_password(self, username, supplied):
            return username == "bench" and secrets.compare_digest(supplied, password)

    class FaultServer(asyncssh.SFTPServer):
        limited = None

        def open(self, path, pflags, attrs):
            if not path.startswith(b"/limited/"):
                return super().open(path, pflags, attrs)
            if self.limited is not None:
                raise asyncssh.SFTPFailure("Only one open handle allowed")
            self.limited = super().open(path, pflags, attrs)
            return self.limited

        def close(self, file_obj):
            if self.limited is file_obj:
                self.limited = None
            return super().close(file_obj)

        def write(self, file_obj, offset, data):
            path = os.fsdecode(file_obj.name)
            fail = path.endswith("retry.bin") and offset >= 1024**2
            if (fail or path.endswith("batch-fail.bin")) and path not in failed:
                failed.add(path)
                raise asyncssh.SFTPFailure("Injected WRITE error")
            return super().write(file_obj, offset, data)

    failed = set()
    sftp_server = FaultServer if args.verify else asyncssh.SFTPServer
    with tempfile.TemporaryDirectory(prefix="guyan-sftp-") as tmp:
        async with AsyncExitStack() as stack:
            endpoints = []
            for name in ("a", "b"):
                root = Path(tmp) / name
                root.mkdir()
                key = asyncssh.generate_private_key("ssh-ed25519")
                server = await stack.enter_async_context(await asyncssh.listen(
                    "127.0.0.1", 0, server_factory=Server, server_host_keys=[key],
                    max_sessions=1 if args.single_channel else 10,
                    sftp_factory=lambda chan, path=root: sftp_server(chan, chroot=str(path)),
                ))
                port = server.get_port()
                if args.rtt or args.mbps:
                    proxy = await stack.enter_async_context(await asyncio.start_server(
                        lambda r, w, p=port: relay(r, w, p, args.rtt / 2000, args.mbps),
                        "127.0.0.1", 0,
                    ))
                    port = proxy.sockets[0].getsockname()[1]
                endpoints.append(dict(port=port, fingerprint=key.get_fingerprint()))
            child = await asyncio.create_subprocess_exec(
                "node", *(["--expose-gc"] if args.rss else []),
                str(Path(__file__).with_suffix(".cjs")), str(args.binary.resolve()),
                stdin=asyncio.subprocess.PIPE,
            )
            config = dict(tmp=tmp, endpoints=endpoints, password=password, rtt=args.rtt,
                          mib=args.mib, runs=args.runs, version=asyncssh.__version__,
                          files=args.files, singleChannel=args.single_channel, reconnect=args.reconnect,
                          verify=args.verify, mbps=args.mbps, rss=args.rss)
            try:
                await child.communicate(json.dumps(config).encode())
            finally:
                if child.returncode is None:
                    child.kill()
                    await child.wait()
            return child.returncode


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, help="Release .node binary with the napi feature")
    parser.add_argument("--rtt", type=int, default=20, help="Added round-trip delay per SSH leg (ms)")
    parser.add_argument("--mbps", type=int, default=0, help="TCP payload limit per direction (Mbit/s, 0 = unlimited)")
    parser.add_argument("--mib", type=int, default=8, help="Payload size in MiB")
    parser.add_argument("--runs", type=int, default=3, help="Measured repetitions per direction")
    parser.add_argument("--files", type=int, default=1, help="Split payload into a directory of N files")
    parser.add_argument("--single-channel", action="store_true", help="Reject additional SSH channels")
    parser.add_argument("--reconnect", action="store_true", help="Use fresh sessions between repetitions")
    parser.add_argument("--verify", action="store_true", help="Run pause, resume and error checks instead of timing")
    parser.add_argument("--rss", action="store_true", help="Stream a large payload and sample the Node process working set")
    args = parser.parse_args()
    if args.rss and (args.files != 1 or args.verify):
        parser.error("--rss needs a single-file timing run")
    if args.rtt < 0 or args.mbps < 0 or args.runs < 1 or args.mib < 1 or not 1 <= args.files <= args.mib * 1024**2:
        parser.error("Use a non-negative delay and positive payload size and repetitions")
    raise SystemExit(asyncio.run(run(args)))
