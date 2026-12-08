import { expect, open, test } from "nsh/test";

for (const scheme of ["light", "dark"] satisfies ("light" | "dark")[]) {
  test(`${scheme}: settings and appearance survive reopening`, async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1000, height: 780, colorScheme: scheme, reducedMotion: true });
    await app.waitFor("id:agent-roster");
    expect(app.shows("打开 GitHub 仓库")).toBe(true);
    await app.press("设置");
    await app.waitFor("id:app-settings");
    await app.press("深色");
    await app.waitUntil(() => app.storage().appearance === "dark");
    await app.waitUntil(() => app.viewStyle("id:agent-roster")?.backgroundColor === "#202023ff");
    await app.press("关闭应用设置");
    await app.press("收起侧栏");
    await app.press("设置");
    await app.waitFor("id:app-settings");
    await app.press("管理当前助手 ›");
    await app.waitFor("id:task-panel");
    const next = await open("./App.tsx", { platform: "macos", width: 1000, height: 780, colorScheme: "light", storage: app.storage(), reducedMotion: true });
    await next.waitFor("id:agent-roster");
    await next.waitUntil(() => next.viewStyle("id:agent-roster")?.backgroundColor === "#202023ff");
    await next.press("设置");
    await next.waitFor("id:app-settings");
    expect(next.storage().appearance).toBe("dark");
  });
}
