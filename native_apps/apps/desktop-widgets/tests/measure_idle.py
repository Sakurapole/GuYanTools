"""Measure a single test engine PID. No process control or desktop input."""
import ctypes as c
from ctypes import wintypes as w
import json
import sys
import time

kernel = c.WinDLL("kernel32", use_last_error=True)
kernel.OpenProcess.restype = w.HANDLE
kernel.OpenProcess.argtypes = (w.DWORD, w.BOOL, w.DWORD)
kernel.CloseHandle.argtypes = (w.HANDLE,)
kernel.GetProcessTimes.argtypes = (w.HANDLE,) + (c.POINTER(c.c_uint64),) * 4

class Counters(c.Structure):
    _fields_ = [("cb", w.DWORD), ("faults", w.DWORD)] + [
        (s, c.c_size_t) for s in ["peak", "rss", "peakPool", "pool", "peakNonPaged",
                                  "nonPaged", "pagefile", "peakPagefile", "private"]]

kernel.K32GetProcessMemoryInfo.argtypes = (w.HANDLE, c.POINTER(Counters), w.DWORD)

def sample(handle):
    times = [c.c_uint64() for _ in range(4)]
    memory = Counters()
    memory.cb = c.sizeof(Counters)
    if not kernel.GetProcessTimes(handle, *(c.byref(t) for t in times)):
        raise c.WinError(c.get_last_error())
    if not kernel.K32GetProcessMemoryInfo(handle, c.byref(memory), memory.cb):
        raise c.WinError(c.get_last_error())
    return time.perf_counter(), (times[2].value+times[3].value)/1e7, memory

pid = int(sys.argv[1])
handle = kernel.OpenProcess(0x410, False, pid)
if not handle:
    raise c.WinError(c.get_last_error())
try:
    time.sleep(1)
    begin, cpu, memory = sample(handle)
    time.sleep(float(sys.argv[2]))
    end, cpu_after, after = sample(handle)
    print(json.dumps({"seconds": round(end-begin, 2),
                      "singleCorePercent": round(100*(cpu_after-cpu)/(end-begin), 3),
                      "privateMiB": round(after.private/1048576, 2),
                      "workingSetMiB": round(after.rss/1048576, 2)}))
finally:
    kernel.CloseHandle(handle)
