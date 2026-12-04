import { expect, open, test } from "nsh/test";

// tests/acp.py --ui prepares the local fixture executable and arguments.
test("select a custom ACP engine, chat, then deny and allow one tool call", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, height: 780 });
  await app.waitFor("id:agent-Mushroom");
  await app.press("id:avatar");
  await app.press("助手设置");
  await app.press("自定义 ACP");
  await app.type("ACP 名称", "协议测试");
  await app.press("保存");
  await app.waitUntil(() => !app.shows("id:settings-panel"));
  for (const [decision, result] of [["拒绝", "False:reject_once"], ["仅批准本次", "True:allow_once"]]) {
    await app.type("id:composer", "请执行测试");
    await app.press("id:send");
    await app.waitFor(decision, { timeout: 20000 });
    await app.press(decision);
    await app.waitFor(result, { timeout: 20000 });
  }
  expect(app.shows("True:allow_once")).toBe(true);
});
