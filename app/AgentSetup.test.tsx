import { expect, open, test } from "nsh/test";

// Run via tests/onboarding_ui.py to use a fresh or pre-upgrade database and local ACP fixture.
test("new assistant connects before naming and starts with an editable suggestion", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 640, height: 780 });
  await app.waitFor("连接你的第一个本地 Agent");
  expect(app.shows("id:composer")).toBe(false);
  expect(app.shows("助手名字")).toBe(false);
  await app.waitFor("id:choose-devin");
  expect(app.enabled("id:connect-agent")).toBe(false);
  await app.press("id:choose-custom");
  await app.type("ACP 名称", "测试连接");
  await app.type("可执行文件", "/no-such-local-agent");
  await app.press("id:connect-agent");
  await app.waitUntil(() => app.texts().some(t => t.includes("找不到 /no-such-local-agent")));
  expect(app.shows("助手名字")).toBe(false);
  await app.press("id:choose-devin");
  await app.press("id:connect-agent");
  await app.waitFor("助手名字");
  expect(app.value("助手名字")).toBe("");
  expect(app.enabled("id:finish-setup")).toBe(false);
  await app.type("助手名字", "潮声");
  await app.press("id:finish-setup");
  await app.waitFor("给潮声发消息");
  await app.press("id:conversation-starter");
  expect(app.value("id:composer")).toBe("你能帮我做什么？");
}, 90000);

test("migration keeps chat accessible and reconnects without renaming", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 920, height: 720 });
  await app.waitFor("之前的对话");
  expect(app.shows("id:composer")).toBe(false);
  await app.press("id:migrate-agent");
  await app.waitFor("为小岚更换本地 Agent");
  await app.press("返回聊天历史");
  await app.waitFor("之前的对话");
  await app.press("id:migrate-agent");
  await app.waitFor("id:choose-devin");
  await app.press("id:choose-devin");
  await app.press("id:connect-agent");
  await app.waitFor("给小岚发消息");
  expect(app.shows("之前的对话")).toBe(true);
  expect(app.shows("助手名字")).toBe(false);
}, 90000);
