export async function activate(api, context, signal) { signal.throwIfAborted(); await api.lifecycle.ready(); }
