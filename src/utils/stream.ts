type WriteFunction = (this: any, ...args: any[]) => any;

type WrapLayer = {
  owner: object;
  onData: (args: any[]) => void;
  previous: WriteFunction;
  wrapper: WriteFunction;
  active: boolean;
};

const WRAP_LAYERS = Symbol.for("consola.wrap.layers");
const WRAP_LAYER = Symbol.for("consola.wrap.layer");
const WRAP_BACKUPS = Symbol.for("consola.wrap.backups");
const WRAP_ACTIVE = Symbol.for("consola.wrap.active");

const fallbackRegistries = new WeakMap<object, Map<string, WrapLayer[]>>();
const fallbackBackups = new WeakMap<object, Set<string>>();
const fallbackActive = new WeakMap<object, Set<string>>();

function getRegistries(target: any): Map<string, WrapLayer[]> {
  let registries = target[WRAP_LAYERS] as Map<string, WrapLayer[]> | undefined;
  if (!registries) {
    registries = fallbackRegistries.get(target);
  }
  if (!registries) {
    registries = new Map();
    try {
      Object.defineProperty(target, WRAP_LAYERS, {
        value: registries,
        configurable: true,
      });
    } catch {
      fallbackRegistries.set(target, registries);
    }
  }
  return registries;
}

function peekRegistries(target: any): Map<string, WrapLayer[]> | undefined {
  return (
    (target[WRAP_LAYERS] as Map<string, WrapLayer[]> | undefined) ||
    fallbackRegistries.get(target)
  );
}

function getBackups(target: any): Set<string> {
  let backups = target[WRAP_BACKUPS] as Set<string> | undefined;
  if (!backups) {
    backups = fallbackBackups.get(target);
  }
  if (!backups) {
    backups = new Set();
    try {
      Object.defineProperty(target, WRAP_BACKUPS, {
        value: backups,
        configurable: true,
      });
    } catch {
      fallbackBackups.set(target, backups);
    }
  }
  return backups;
}

function getActiveWrites(target: any): Set<string> {
  let active = target[WRAP_ACTIVE] as Set<string> | undefined;
  if (!active) {
    active = fallbackActive.get(target);
  }
  if (!active) {
    active = new Set();
    try {
      Object.defineProperty(target, WRAP_ACTIVE, {
        value: active,
        configurable: true,
      });
    } catch {
      fallbackActive.set(target, active);
    }
  }
  return active;
}

/**
 * Adds one layer on top of a writable method. Layers are independent: removing
 * any layer repairs the chain so the remaining layers keep working.
 */
export function wrapWriteMethod(
  target: any,
  key: string,
  owner: object,
  onData: (args: any[]) => void,
): void {
  if (!target || typeof target[key] !== "function") {
    return;
  }

  const registries = getRegistries(target);
  let layers = registries.get(key);
  if (!layers) {
    layers = [];
    registries.set(key, layers);
  }

  const existing = layers.find((layer) => layer.owner === owner);
  if (existing) {
    existing.onData = onData;
    return;
  }

  const backupKey = "__" + key;
  if (typeof target[backupKey] !== "function") {
    target[backupKey] = target[key];
    getBackups(target).add(key);
  }

  const previous = target[key] as WriteFunction;
  const layer = {} as WrapLayer;
  const wrapper: WriteFunction = function (...args: any[]) {
    if (!layer.active) {
      return previous.apply(this, args);
    }

    const activeWrites = getActiveWrites(target);
    if (activeWrites.has(key)) {
      const backup = target["__" + key];
      return typeof backup === "function"
        ? backup.apply(this, args)
        : undefined;
    }

    activeWrites.add(key);
    try {
      layer.onData(args);
    } finally {
      activeWrites.delete(key);
    }

    const previousLayer = (previous as any)[WRAP_LAYER] as
      | WrapLayer
      | undefined;
    if (previousLayer) {
      return previous.apply(this, args);
    }
    // The bottom layer replaces the raw write with reporter output.
  };
  (wrapper as any)[WRAP_LAYER] = layer;

  layer.owner = owner;
  layer.onData = onData;
  layer.previous = previous;
  layer.wrapper = wrapper;
  layer.active = true;

  layers.push(layer);
  target[key] = wrapper;
}

/**
 * Removes the layer owned by `owner`. Other layers stay installed.
 */
export function restoreWriteMethod(
  target: any,
  key: string,
  owner: object,
): void {
  const registries = peekRegistries(target);
  const layers = registries?.get(key);
  if (!layers) {
    return;
  }

  const index = layers.findIndex((layer) => layer.owner === owner);
  if (index === -1) {
    return;
  }

  const [layer] = layers.splice(index, 1);
  layer.active = false;

  if (target[key] === layer.wrapper) {
    target[key] = layer.previous;
  } else {
    for (const remaining of layers) {
      if (remaining.previous === layer.wrapper) {
        remaining.previous = layer.previous;
      }
    }
  }

  if (layers.length === 0) {
    registries!.delete(key);
    const backupKey = "__" + key;
    if (
      getBackups(target).has(key) &&
      typeof target[backupKey] === "function" &&
      target[key] === target[backupKey]
    ) {
      delete target[backupKey];
      getBackups(target).delete(key);
    }
  }
}

/**
 * Writes data to a specified NodeJS writable stream. This function supports
 * streams that have a custom `__write` method, and will fall back to the
 * default `write` method if `__write` is not present. `__write` always points
 * to the original writer so reporter output never goes through another
 * consola wrapper.
 *
 * @param {any} data - The data to write to the stream.
 * @param {NodeJS.WriteStream} stream - The writable stream to write the data to.
 * @returns {boolean} `true` if the data has been completely processed.
 */
export function writeStream(data: any, stream: NodeJS.WriteStream) {
  const customWrite = (stream as any).__write;
  const write = typeof customWrite === "function" ? customWrite : stream.write;
  return write.call(stream, data);
}
