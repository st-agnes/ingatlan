const REMOVED_OPTIONS = [
    'wasmBinary',
    'instantiateWasm',
    'mainScriptUrlOrBlob',
];
// JavaScript users get no type errors, so reject input that would be ignored
function readOptions(options, allowThreads) {
    if (options === undefined)
        return {};
    if (options === null ||
        typeof options !== 'object' ||
        Object.getPrototypeOf(options) !== Object.prototype) {
        throw new TypeError('init() takes an options object. Replace init(module, options) with init({ module, ...options }).');
    }
    const removed = REMOVED_OPTIONS.find((name) => name in options);
    if (removed) {
        throw new TypeError(`init() no longer accepts ${removed}. Use init({ module }) with a compiled WebAssembly.Module.`);
    }
    const { module, threads } = options;
    if (threads !== undefined) {
        if (!allowThreads) {
            throw new TypeError('init() does not accept threads here. This codec always runs on one thread.');
        }
        if (!Number.isInteger(threads) || threads < 1) {
            throw new TypeError('init({ threads }) needs a whole number above 0.');
        }
        if (module !== undefined) {
            throw new TypeError('init() takes module or threads, not both. A custom module always runs on one thread.');
        }
    }
    return options;
}
export function createCodec(load, settings) {
    let instance;
    async function start({ module, threads, ...options }) {
        const loaded = await load({ module, threads });
        const wasm = module !== null && module !== void 0 ? module : loaded.module;
        return loaded.factory({
            noInitialRun: true,
            ...(wasm && {
                instantiateWasm(imports, callback) {
                    const wasmInstance = new WebAssembly.Instance(wasm, imports);
                    // Threads need the module as well
                    callback(wasmInstance, wasm);
                    return wasmInstance.exports;
                },
            }),
            ...options,
        });
    }
    function set(options) {
        const next = start(options);
        instance = next;
        // Forget a failed load so the next call can try again
        next.catch(() => {
            if (instance === next)
                instance = undefined;
        });
        return next;
    }
    async function init(options) {
        await set(readOptions(options, (settings === null || settings === void 0 ? void 0 : settings.threads) === true));
    }
    return { init, get: () => instance !== null && instance !== void 0 ? instance : set({}) };
}
