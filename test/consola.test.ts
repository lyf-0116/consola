import { describe, test, expect, vi } from "vitest";
import { ConsolaReporter, LogLevels, LogObject, createConsola } from "../src";
import { BrowserReporter } from "../src/reporters/browser";

describe("consola", () => {
  test("can set level", () => {
    const consola = createConsola();
    expect(consola.level).toBe(1);

    for (let i = 0; i <= 5; i++) {
      consola.level = i;
      expect(consola.level).toBe(i);
    }
  });

  test("silent log level does't print logs", async () => {
    const logs: LogObject[] = [];
    const TestReporter: ConsolaReporter = {
      log(logObj) {
        logs.push(logObj);
      },
    };

    const consola = createConsola({
      throttle: 100,
      level: LogLevels.silent,
      reporters: [TestReporter],
    });

    for (let i = 0; i < 10; i++) {
      consola.log("SPAM");
    }

    await wait(200);
    expect(logs.length).toBe(0);
  });

  test("can see spams without ending log", async () => {
    const logs: LogObject[] = [];
    const TestReporter: ConsolaReporter = {
      log(logObj) {
        logs.push(logObj);
      },
    };

    const consola = createConsola({
      throttle: 100,
      level: LogLevels.info,
      reporters: [TestReporter],
    });
    for (let i = 0; i < 10; i++) {
      consola.log("SPAM");
    }
    await wait(300);
    expect(logs.length).toBe(7);
    // 6 + Last one indicating it repeated 4

    expect(logs.at(-1)!.args).toEqual(["SPAM", "(repeated 4 times)"]);
  });

  test("resumeLogs preserves raw arguments", () => {
    const logs: LogObject[] = [];
    const TestReporter: ConsolaReporter = {
      log(logObj) {
        logs.push(logObj);
      },
    };

    const consola = createConsola({
      level: LogLevels.info,
      throttle: 0,
      reporters: [TestReporter],
    });

    consola.pauseLogs();
    consola.log.raw({ message: "hello" });
    consola.resumeLogs();

    expect(logs.length).toBe(1);
    expect(logs[0].args).toEqual([{ message: "hello" }]);
  });

  test("queued logs keep their original date", () => {
    vi.useFakeTimers();
    try {
      const logs: LogObject[] = [];
      const TestReporter: ConsolaReporter = {
        log(logObj) {
          logs.push(logObj);
        },
      };

      const consola = createConsola({
        level: LogLevels.info,
        throttle: 0,
        reporters: [TestReporter],
      });

      vi.setSystemTime(new Date("2020-01-01T00:00:00.000Z"));
      consola.pauseLogs();
      consola.info("queued");
      vi.setSystemTime(new Date("2020-01-01T00:00:10.000Z"));
      consola.resumeLogs();

      expect(logs[0].date.toISOString()).toBe("2020-01-01T00:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  test("pause and resume state is scoped to each instance", () => {
    const aLogs: LogObject[] = [];
    const bLogs: LogObject[] = [];
    const createTestConsola = (logs: LogObject[]) =>
      createConsola({
        level: LogLevels.info,
        throttle: 0,
        reporters: [
          {
            log(logObj) {
              logs.push(logObj);
            },
          },
        ],
      });
    const a = createTestConsola(aLogs);
    const b = createTestConsola(bLogs);

    a.pauseLogs();
    a.info("a queued");
    b.info("b immediate");

    expect(aLogs.length).toBe(0);
    expect(bLogs.map((log) => log.args[0])).toEqual(["b immediate"]);

    b.pauseLogs();
    b.info("b queued");
    a.resumeLogs();

    expect(aLogs.map((log) => log.args[0])).toEqual(["a queued"]);
    expect(bLogs.map((log) => log.args[0])).toEqual(["b immediate"]);

    b.resumeLogs();
    expect(bLogs.map((log) => log.args[0])).toEqual([
      "b immediate",
      "b queued",
    ]);
  });

  test("uses the final log object level for admission", () => {
    const logs: LogObject[] = [];
    const TestReporter: ConsolaReporter = {
      log(logObj) {
        logs.push(logObj);
      },
    };

    const consola = createConsola({
      level: LogLevels.log,
      throttle: 0,
      reporters: [TestReporter],
    });

    consola.info({
      message: "dropped by object level",
      level: LogLevels.trace,
    });
    consola.error({
      message: "also dropped by object level",
      level: LogLevels.trace,
    });
    consola.info({ message: "kept", level: LogLevels.error });

    expect(logs.length).toBe(1);
    expect(logs[0].args).toEqual(["kept"]);
    expect(logs[0].level).toBe(LogLevels.error);
  });

  test("browser reporter routes levels through console backups", () => {
    const channels = ["error", "warn", "log"] as const;
    const original = new Map<string, any>();
    const calls: Record<(typeof channels)[number], any[]> = {
      error: [],
      warn: [],
      log: [],
    };

    try {
      for (const channel of channels) {
        original.set(channel, (console as any)[`__${channel}`]);
        (console as any)[`__${channel}`] = (...args: any[]) => {
          calls[channel].push(args);
        };
      }

      const reporter = new BrowserReporter({});
      for (const level of [LogLevels.error, 1.5, LogLevels.info]) {
        reporter.log({
          date: new Date(),
          args: ["message"],
          level,
          tag: "",
          type: "log",
        });
      }

      expect(calls.error).toHaveLength(1);
      expect(calls.warn).toHaveLength(1);
      expect(calls.log).toHaveLength(1);
    } finally {
      for (const channel of channels) {
        const backup = original.get(channel);
        if (backup) {
          (console as any)[`__${channel}`] = backup;
        } else {
          delete (console as any)[`__${channel}`];
        }
      }
    }
  });
});

function wait(delay) {
  return new Promise((resolve) => {
    setTimeout(resolve, delay);
  });
}
