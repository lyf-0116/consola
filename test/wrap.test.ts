import { afterEach, describe, expect, test } from "vitest";
import type { ConsolaReporter, LogObject } from "../src";
import { LogLevels, createConsola } from "../src";
import { BasicReporter } from "../src/reporters/basic";

type MemoryStream = {
  write: (data: any) => boolean;
  lines: string[];
};

function createStream() {
  const stream: MemoryStream = {
    lines: [],
    write(data: any) {
      stream.lines.push(String(data));
      return true;
    },
  };
  return stream;
}

function createCapture(stream: MemoryStream, tag: string) {
  const logs: LogObject[] = [];
  const reporter: ConsolaReporter = {
    log(logObj) {
      logs.push(logObj);
    },
  };
  const consola = createConsola({
    level: 3,
    throttle: 0,
    defaults: { tag },
    reporters: [reporter],
    stdout: stream as any,
    stderr: stream as any,
    formatOptions: { date: true, colors: false, compact: true },
  });
  return { consola, logs };
}

const restorers: Array<() => void> = [];

afterEach(() => {
  for (const restore of restorers.splice(0)) {
    restore();
  }
});

describe("stacked stream wrappers", () => {
  test("both active instances receive every raw write exactly once", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    restorers.push(
      () => a.consola.restoreStd(),
      () => b.consola.restoreStd(),
    );

    a.consola.wrapStd();
    b.consola.wrapStd();

    for (let i = 0; i < 10; i++) {
      stream.write(`record-${i}\n`);
    }

    expect(a.logs).toHaveLength(10);
    expect(b.logs).toHaveLength(10);
    for (const log of [...a.logs, ...b.logs]) {
      expect(log.date).toBeInstanceOf(Date);
    }
    expect(a.logs[0].tag).toBe("a");
    expect(b.logs[0].tag).toBe("b");
  });

  test("restoring the bottom instance keeps the top instance working", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    restorers.push(
      () => a.consola.restoreStd(),
      () => b.consola.restoreStd(),
    );

    a.consola.wrapStd();
    b.consola.wrapStd();
    stream.write("before\n");

    a.consola.restoreStd();
    stream.write("after\n");

    expect(a.logs.map((log) => log.args[0])).toEqual(["before"]);
    expect(b.logs.map((log) => log.args[0])).toEqual(["before", "after"]);
    expect(b.logs[1].date).toBeInstanceOf(Date);
    expect(b.logs[1].tag).toBe("b");
  });

  test("restoring the top instance keeps the bottom instance working", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    restorers.push(
      () => a.consola.restoreStd(),
      () => b.consola.restoreStd(),
    );

    a.consola.wrapStd();
    b.consola.wrapStd();
    stream.write("before\n");

    b.consola.restoreStd();
    stream.write("after\n");

    expect(b.logs.map((log) => log.args[0])).toEqual(["before"]);
    expect(a.logs.map((log) => log.args[0])).toEqual(["before", "after"]);
    expect(a.logs[1].date).toBeInstanceOf(Date);
    expect(a.logs[1].tag).toBe("a");
  });

  test("alternating overlapping restarts never lose a record", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    restorers.push(
      () => a.consola.restoreStd(),
      () => b.consola.restoreStd(),
    );

    for (let round = 0; round < 50; round++) {
      const aFirst = round % 2 === 0;
      const first = aFirst ? a : b;
      const second = aFirst ? b : a;
      const firstCount = first.logs.length;
      const secondCount = second.logs.length;

      first.consola.wrapStd();
      second.consola.wrapStd();

      for (let i = 0; i < 2; i++) {
        const record = `round-${round}-${i}`;
        stream.write(record + "\n");
        expect(
          first.logs.slice(firstCount).map((log) => log.args[0]),
        ).toContain(record);
        expect(
          second.logs.slice(secondCount).map((log) => log.args[0]),
        ).toContain(record);
      }

      // Exit one side while the other is still alive.
      first.consola.restoreStd();
      const survivorRecord = `round-${round}-survivor`;
      stream.write(survivorRecord + "\n");

      second.consola.restoreStd();
      expect(second.logs.map((log) => log.args[0])).toContain(survivorRecord);
      expect(first.logs.map((log) => log.args[0])).not.toContain(
        survivorRecord,
      );
    }

    for (const log of [...a.logs, ...b.logs]) {
      expect(log.date).toBeInstanceOf(Date);
    }
    for (const capture of [a, b]) {
      const messages = capture.logs.map((log) => log.args[0] as string);
      expect(messages).toHaveLength(125);
      expect(new Set(messages).size).toBe(125);
    }
  });

  test("a paused instance queues its copy without blocking the live one", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    restorers.push(
      () => a.consola.restoreStd(),
      () => b.consola.restoreStd(),
    );

    a.consola.wrapStd();
    b.consola.wrapStd();
    a.consola.pauseLogs();

    const emittedAt = new Date();
    stream.write("during-restart\n");

    expect(b.logs.map((log) => log.args[0])).toEqual(["during-restart"]);
    expect(a.logs).toHaveLength(0);

    a.consola.resumeLogs();
    expect(a.logs.map((log) => log.args[0])).toEqual(["during-restart"]);
    expect(a.logs[0].tag).toBe("a");
    expect(a.logs[0].date).toBeInstanceOf(Date);
    expect(a.logs[0].date.getTime()).toBeGreaterThanOrEqual(
      emittedAt.getTime() - 1,
    );
    expect(b.logs).toHaveLength(1);
  });

  test("does not feed reporter output back into the wrapper", () => {
    const stream = createStream();
    const consola = createConsola({
      level: 3,
      throttle: 0,
      defaults: { tag: "platform" },
      reporters: [
        {
          log(logObj, ctx) {
            ctx.options.stdout!.write(JSON.stringify(logObj) + "\n");
          },
        },
      ],
      stdout: stream as any,
      stderr: stream as any,
      formatOptions: { date: true, colors: false, compact: true },
    });
    restorers.push(() => consola.restoreStd());
    consola.wrapStd();

    stream.write("record\n");

    expect(stream.lines).toHaveLength(1);
    const record = JSON.parse(stream.lines[0]);
    expect(record.args).toEqual(["record"]);
    expect(record.tag).toBe("platform");
    expect(typeof record.date).toBe("string");
  });
});

describe("stacked console wrappers", () => {
  test("each active instance sees console calls and restores independently", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");
    const originalLog = console.log;

    try {
      a.consola.wrapConsole();
      b.consola.wrapConsole();

      console.log("first");
      expect(a.logs.map((log) => log.args[0])).toEqual(["first"]);
      expect(b.logs.map((log) => log.args[0])).toEqual(["first"]);

      b.consola.restoreConsole();
      console.log("second");
      expect(a.logs.map((log) => log.args[0])).toEqual(["first", "second"]);
      expect(b.logs.map((log) => log.args[0])).toEqual(["first"]);
    } finally {
      a.consola.restoreConsole();
      b.consola.restoreConsole();
      console.log = originalLog;
    }
  });
});

describe("level routing through wrappers", () => {
  test("keeps low levels on stderr and the rest on stdout", () => {
    const stdout = createStream();
    const stderr = createStream();
    const consola = createConsola({
      level: 5,
      throttle: 0,
      reporters: [new BasicReporter()],
      stdout: stdout as any,
      stderr: stderr as any,
      formatOptions: { date: false, colors: false, compact: true },
    });
    restorers.push(() => consola.restoreStd());
    consola.wrapStd();

    stderr.write("error line\n");
    stdout.write("info line\n");

    // Raw stream writes are admitted as type "log" (level 2).
    expect(stdout.lines).toHaveLength(2);
    expect(stderr.lines).toHaveLength(0);
    expect(stdout.lines.every((line) => line.includes("[log]"))).toBe(true);
  });
});

describe("instance state", () => {
  test("pause and resume stay scoped to one instance", () => {
    const stream = createStream();
    const a = createCapture(stream, "a");
    const b = createCapture(stream, "b");

    a.consola.pauseLogs();
    a.consola.info("a queued");
    b.consola.info("b immediate");

    expect(a.logs).toHaveLength(0);
    expect(b.logs.map((log) => log.args[0])).toEqual(["b immediate"]);

    b.consola.pauseLogs();
    b.consola.info("b queued");
    a.consola.resumeLogs();

    expect(a.logs.map((log) => log.args[0])).toEqual(["a queued"]);
    expect(b.logs.map((log) => log.args[0])).toEqual(["b immediate"]);

    b.consola.resumeLogs();
    expect(b.logs.map((log) => log.args[0])).toEqual([
      "b immediate",
      "b queued",
    ]);
  });

  test("admits logs using the level of the final log object", () => {
    const stream = createStream();
    const capture = createCapture(stream, "a");
    capture.consola.level = LogLevels.log;

    capture.consola.info({
      message: "dropped by object level",
      level: LogLevels.trace,
    });
    capture.consola.info({ message: "kept", level: LogLevels.error });

    expect(capture.logs).toHaveLength(1);
    expect(capture.logs[0].args).toEqual(["kept"]);
    expect(capture.logs[0].level).toBe(LogLevels.error);
  });
});
