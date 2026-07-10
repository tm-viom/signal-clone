/**
 * End-to-end verification of the Signal clone UI.
 *
 * Drives two concurrent browser sessions (Alice and Bob) against a running app, so the
 * real-time paths — delivery, ticks, typing, presence, toasts — are exercised the way a
 * user would exercise them, not mocked.
 *
 * Prerequisites: backend on :8000 (freshly seeded) and frontend on :3000.
 *   cd backend  && .venv/bin/python -m app.seed && .venv/bin/uvicorn app.main:app --port 8000
 *   cd frontend && npm run dev
 *   cd frontend && npm run test:e2e
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "output");
fs.mkdirSync(SHOTS, { recursive: true });

const pass = [], fail = [];
const check = (name, cond, detail = "") => {
  (cond ? pass : fail).push(name);
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  — ${detail}` : ""}`);
};

/** Wait for a locator, reporting pass/fail rather than throwing. */
async function expectVisible(name, locator, timeout = 8000) {
  try {
    await locator.first().waitFor({ state: "visible", timeout });
    check(name, true);
    return true;
  } catch {
    check(name, false, "never became visible");
    return false;
  }
}

const consoleErrors = [];

async function newSession(browser, phone, label, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(`[${label}] ${m.text()}`));
  page.on("pageerror", (e) => consoleErrors.push(`[${label}] pageerror: ${e.message}`));

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="phone"]', phone);
  await page.fill('input[name="otp"]', "123456");
  await page.click('button[type="submit"]');
  await page.waitForURL(`${BASE}/`, { timeout: 15000 });
  await page.getByTestId("conversation-list").getByText("Design Team").waitFor({ timeout: 15000 });
  return { context, page };
}

/** The thread, never the sidebar preview — they render identical text. */
const thread = (page) => page.getByTestId("message-list");
const badge = (page, href) => page.locator(`a[href="${href}"] [aria-label*="unread"]`);

const browser = await chromium.launch();

console.log("\n── Auth + conversation list");
const alice = await newSession(browser, "+14155550101", "alice");
check("alice logs in and lands on the app", alice.page.url() === `${BASE}/`);
check("unread badge renders on Bob's row", (await badge(alice.page, "/chat/1").count()) === 1);
check("Bob's unread count is 2", (await badge(alice.page, "/chat/1").textContent()) === "2");
check(
  "list is sorted by recency (David Park first)",
  (await alice.page.locator("aside a[href^='/chat/']").first().textContent())?.includes("David Park"),
);
check("theme defaults to dark", await alice.page.evaluate(() => document.documentElement.classList.contains("dark")));
await alice.page.screenshot({ path: `${SHOTS}/01-list-dark.png` });

console.log("\n── Empty state");
check("empty state shows the Signal tagline", await alice.page.isVisible("text=Select a chat to start messaging."));

console.log("\n── Opening a conversation");
await alice.page.locator('a[href="/chat/1"]').click();
await alice.page.waitForURL(/\/chat\/1$/);
await expectVisible("message history renders", thread(alice.page).getByText("The revenue projection chart"));
await expectVisible("date separator renders", thread(alice.page).getByText(/^(Today|Yesterday)$/));
await expectVisible("encryption notice is present", thread(alice.page).getByText(/end-to-end encrypted \(simulated\)/));
await alice.page.waitForTimeout(700);
check("unread badge clears after opening", (await badge(alice.page, "/chat/1").count()) === 0);
await alice.page.screenshot({ path: `${SHOTS}/02-chat-dark.png` });

console.log("\n── Seeded tick states (Alice's own messages)");
check("read (blue double-check) present", (await thread(alice.page).locator('[aria-label="Read"]').count()) > 0);
await alice.page.goto(`${BASE}/chat/3`);
await expectVisible("chat 3 loaded", thread(alice.page).getByText("See you there"));
check("single check on an undelivered message", (await thread(alice.page).locator('[aria-label="Sent"]').count()) >= 1);
await alice.page.goto(`${BASE}/chat/2`);
await expectVisible("chat 2 loaded", thread(alice.page).getByText("Let me know if the type scale"));
check("double check on delivered-not-read", (await thread(alice.page).locator('[aria-label="Delivered"]').count()) >= 1);

console.log("\n── Real-time: two live sessions");
const bob = await newSession(browser, "+14155550102", "bob");
await bob.page.goto(`${BASE}/chat/1`);
await thread(bob.page).getByText("Are we still on for the 3pm sync").waitFor();
await alice.page.goto(`${BASE}/chat/1`);
await thread(alice.page).getByText("Are we still on for the 3pm sync").waitFor();
await alice.page.waitForTimeout(900);

await expectVisible("presence shows the other user online", alice.page.locator("header").getByText("Online"));

await alice.page.fill('textarea[aria-label="Message"]', "typing test");
await expectVisible("typing indicator appears for the recipient", bob.page.getByText("Alice Johnson is typing…"), 6000);

const text = `playwright hello ${Date.now()}`;
await alice.page.fill('textarea[aria-label="Message"]', text);
await alice.page.press('textarea[aria-label="Message"]', "Enter");

await expectVisible("sender sees the message immediately (optimistic)", thread(alice.page).getByText(text), 3000);
await expectVisible("recipient receives the message over WS", thread(bob.page).getByText(text), 6000);

await alice.page
  .waitForFunction(
    (t) => {
      const p = [...document.querySelectorAll("p")].find((n) => n.textContent === t);
      return Boolean(p?.closest("div.rounded-2xl")?.querySelector('[aria-label="Read"]'));
    },
    text,
    { timeout: 8000 },
  )
  .then(() => check("sender's bubble reaches 'read' while recipient is viewing", true))
  .catch(() => check("sender's bubble reaches 'read' while recipient is viewing", false, "stuck below read"));

console.log("\n── Toast for a message in a non-active conversation");
await bob.page.goto(`${BASE}/`);
await bob.page.getByTestId("conversation-list").getByText("Design Team").waitFor();
await bob.page.waitForTimeout(400);
const text2 = `toast probe ${Date.now()}`;
await alice.page.fill('textarea[aria-label="Message"]', text2);
await alice.page.press('textarea[aria-label="Message"]', "Enter");
await expectVisible("recipient gets a toast", bob.page.locator('[role="status"]').getByText("Alice Johnson"), 6000);
await expectVisible("recipient's list shows a new unread badge", badge(bob.page, "/chat/1"), 4000);
await bob.page.screenshot({ path: `${SHOTS}/03-toast.png` });

console.log("\n── Groups");
await alice.page.goto(`${BASE}/chat/5`);
await expectVisible("group thread loaded", thread(alice.page).getByText("The new icon set is in Figma"));
check("group shows sender names above bubbles", await thread(alice.page).getByText("Carol Nguyen").first().isVisible());
check("system message renders in-thread", await thread(alice.page).getByText("Alice Johnson created the group").isVisible());
await alice.page.locator("header button").filter({ hasText: "Design Team" }).click();
await expectVisible("group details panel opens", alice.page.getByText("Group info"));
check("admin badge renders", await alice.page.getByText("Admin", { exact: true }).first().isVisible());
check("admin sees the Add button", await alice.page.getByRole("button", { name: "Add" }).isVisible());
await alice.page.screenshot({ path: `${SHOTS}/04-group-details.png` });

console.log("\n── Reply flow");
await alice.page.goto(`${BASE}/chat/1`);
await thread(alice.page).getByText("Much better").waitFor();
// Scope to the hovered message's own row, not just the first Reply button on the page.
const muchBetterRow = thread(alice.page).locator("div.group").filter({ hasText: "Much better" }).last();
await muchBetterRow.hover();
await muchBetterRow.getByRole("button", { name: "Reply" }).click();
await expectVisible("reply preview appears in the composer", alice.page.getByText(/^Replying to/));
check("reply preview names the right sender", await alice.page.getByText("Replying to Bob Smith").isVisible());
const replyText = `reply ${Date.now()}`;
await alice.page.fill('textarea[aria-label="Message"]', replyText);
await alice.page.press('textarea[aria-label="Message"]', "Enter");
await expectVisible("reply sends", thread(alice.page).getByText(replyText), 5000);
await alice.page.waitForTimeout(400);
const quoted = thread(alice.page).locator("div.group").filter({ hasText: replyText }).last();
check("sent reply quotes the parent message", (await quoted.getByText("Much better").count()) > 0);
await alice.page.screenshot({ path: `${SHOTS}/09-reply.png` });

console.log("\n── Reactions");
await muchBetterRow.hover();
await muchBetterRow.getByRole("button", { name: "React" }).click();
await alice.page.getByRole("button", { name: "React with 👍" }).click();
await expectVisible("reaction pill appears under the bubble", thread(alice.page).getByRole("button", { name: /👍/ }), 5000);

console.log("\n── Coming-soon placeholders");
await alice.page.click('button[aria-label="Start voice call"]');
await expectVisible("voice call shows a coming-soon toast", alice.page.locator('[role="status"]').getByText("Voice calls"));
await alice.page.goto(`${BASE}/stories`);
await expectVisible("stories placeholder renders", alice.page.getByText("Coming soon"));
await alice.page.goto(`${BASE}/devices`);
await expectVisible("linked devices placeholder renders", alice.page.getByText("Coming soon"));

console.log("\n── Theme");
await alice.page.goto(`${BASE}/chat/1`);
await alice.page.locator('button[aria-label="Switch to light mode"]').click();
await alice.page.waitForTimeout(300);
check("theme toggles to light", await alice.page.evaluate(() => !document.documentElement.classList.contains("dark")));
await alice.page.screenshot({ path: `${SHOTS}/05-chat-light.png` });
await alice.page.reload();
await alice.page.locator("textarea").waitFor();
check("light theme persists across reload", await alice.page.evaluate(() => !document.documentElement.classList.contains("dark")));
await alice.page.locator('button[aria-label="Switch to dark mode"]').click();

console.log("\n── Search");
await alice.page.goto(`${BASE}/`);
await alice.page.fill('input[aria-label="Search conversations"]', "weekend");
await alice.page.waitForTimeout(300);
check("search filters the conversation list", (await alice.page.locator("aside a[href^='/chat/']").count()) === 1);
await alice.page.fill('input[aria-label="Search conversations"]', "zzzznope");
await expectVisible("search empty state", alice.page.getByText(/No chats matching/));

console.log("\n── Mobile layout");
const mobile = await newSession(browser, "+14155550101", "mobile", { width: 390, height: 844 });
check("mobile shows the list full-width", await mobile.page.getByTestId("conversation-list").isVisible());
await mobile.page.screenshot({ path: `${SHOTS}/06-mobile-list.png` });
await mobile.page.click('a[href="/chat/1"]');
await mobile.page.waitForURL(/\/chat\/1$/);
await mobile.page.locator("textarea").waitFor();
check("mobile hides the list when a chat is open", !(await mobile.page.getByTestId("conversation-list").isVisible()));
check("mobile shows a back button", await mobile.page.locator('button[aria-label="Back to chats"]').isVisible());
await mobile.page.screenshot({ path: `${SHOTS}/07-mobile-chat.png` });

console.log("\n── Registration");
const reg = await browser.newContext();
const rpage = await reg.newPage();
rpage.on("pageerror", (e) => consoleErrors.push(`[reg] pageerror: ${e.message}`));
await rpage.goto(`${BASE}/register`);
await rpage.fill('input[name="phone"]', `+1415555${Math.floor(1000 + Math.random() * 8999)}`);
await rpage.click('button[type="submit"]');
await rpage.locator('input[name="otp"]').waitFor();
await rpage.fill('input[name="otp"]', "123456");
await rpage.click('button[type="submit"]');
await expectVisible("registration reaches the profile step", rpage.getByText("Set up your profile"));
await rpage.fill('input[name="display_name"]', "Playwright Tester");
await rpage.fill('input[name="username"]', `pw${Date.now().toString().slice(-7)}`);
await rpage.click('button[type="submit"]');
await rpage.waitForURL(`${BASE}/`, { timeout: 15000 });
check("registration completes and signs in", rpage.url() === `${BASE}/`);
await expectVisible("new user sees the empty state", rpage.getByText("Select a chat to start messaging."));
await rpage.screenshot({ path: `${SHOTS}/08-new-user.png` });

console.log("\n── Console hygiene");
const realErrors = consoleErrors.filter((e) => !/favicon|React DevTools/i.test(e));
check("no console/page errors", realErrors.length === 0, realErrors.slice(0, 4).join(" | "));

await browser.close();
console.log(`\n${"=".repeat(62)}\n  ${pass.length} passed, ${fail.length} failed`);
if (fail.length) {
  fail.forEach((f) => console.log(`   ✗ ${f}`));
  process.exit(1);
}
