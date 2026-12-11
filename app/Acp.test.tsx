import { expect, open, test } from "nsh/test";

// tests/acp.py --ui prepares the local fixture executable and arguments.
test("select a custom ACP engine, chat, then deny and allow one tool call", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 580, height: 700 });
  await app.waitFor("id:agent-小满");
  await app.press("id:avatar");
  await app.press("id:engine-settings");
  await app.press("id:engine-manage");
  await app.scroll("id:engine-supported", 1200);
  await app.press("id:manage-choice-custom");
  await app.type("ACP 名称", "协议测试");
  const args = app.value("启动参数（JSON 数组）") ?? "[]";
  await app.clear("启动参数（JSON 数组）");
  await app.type("启动参数（JSON 数组）", "[1]");
  await app.press("id:engine-use");
  await app.waitFor("Error: 启动参数需要填写 JSON 字符串数组");
  await app.clear("启动参数（JSON 数组）");
  await app.type("启动参数（JSON 数组）", args);
  await app.press("id:engine-use");
  await app.waitFor("切换到 协议测试");
  await app.press("id:engine-cancel");
  await app.waitUntil(() => !app.shows("id:engine-dialog"));
  await app.press("id:engine-settings");
  await app.waitFor("当前使用 Codex · 默认模型");
  await app.press("id:engine-manage");
  await app.scroll("id:engine-supported", 1200);
  await app.press("id:manage-choice-custom");
  await app.type("ACP 名称", "协议测试");
  await app.press("id:engine-use");
  await app.press("id:engine-apply");
  await app.waitUntil(() => !app.shows("id:engine-dialog"));
  await app.press("关闭事项面板");
  for (const [decision, result] of [["拒绝", "False:reject_once"], ["仅批准本次", "True:allow_once"]]) {
    await app.type("id:composer", "请执行测试");
    await app.press("id:send");
    await app.waitFor(decision, { timeout: 20000 });
    await app.press(decision);
    await app.waitFor(result, { timeout: 20000 });
  }
  expect(app.shows("True:allow_once")).toBe(true);
}, 180000);
