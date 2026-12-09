import { expect, test, type Page } from "./support/test";

import {
  DARK_FLOOR,
  LIGHT_FLOOR,
  floorOf,
  resolved,
  seedStoredTheme,
} from "./support/theme";

/**
 * The Settings screen (#1575), against the shipped `dist/` build: the Settings
 * tile in the Books ≡ menu opens it (#1871) and Back closes it, handing focus
 * back to the ≡; the light/dark control moved
 * there from the ≡ menu and still repaints; the S12 switch changes a chapter's
 * label and is remembered across a reload.
 *
 * The cascade-level theme properties (metas, persistence, the failed-write
 * path) stay in `theme-toggle.spec.ts`, which now reaches the toggle through
 * this screen. This file owns the screen itself.
 */

async function createBook(page: Page, name: string) {
  await page.getByRole("button", { name: "New book" }).click();
  const sheet = page.getByRole("dialog", { name: "Name your new book" });
  await expect(sheet).toBeVisible();
  await page.getByRole("textbox", { name: "Book name" }).fill(name);
  await page.getByRole("button", { name: "Create book", exact: true }).click();
  await expect(sheet).toHaveCount(0);
}

async function createChapter(page: Page, name: string) {
  await page.getByRole("button", { name: /^Add chapter to/ }).click();
  const sheet = page.getByRole("dialog", { name: "Name your new chapter" });
  await expect(sheet).toBeVisible();
  await page.getByRole("textbox", { name: "Chapter name" }).fill(name);
  await page
    .getByRole("button", { name: "Create chapter", exact: true })
    .click();
  await expect(sheet).toHaveCount(0);
}

/** The Books header's ≡; its name grows a count when the log holds rows. */
const menuButton = (page: Page) =>
  page.getByRole("button", { name: /^Open menu/ });
const appMenu = (page: Page) =>
  page.getByRole("dialog", { name: "Menu", exact: true });
/** Settings is a tile in the ≡ menu (#1871): the menu, then the tile. */
async function openSettings(page: Page) {
  await menuButton(page).click();
  await appMenu(page)
    .getByRole("button", { name: "Settings", exact: true })
    .click();
}
const settings = (page: Page) =>
  page.getByRole("dialog", { name: "Settings", exact: true });

test.use({ viewport: { width: 360, height: 740 } });

// The theme row's name and the repaint below start from dark. A fresh context
// is a fresh install, which decides light once its database opens (#1999).
test.beforeEach(({ page }) => seedStoredTheme(page, "dark"));

test("the ≡ menu's Settings tile opens Settings, Back to books closes it, and focus returns to the ≡", async ({
  page,
}) => {
  await page.goto("/");
  await expect(settings(page)).toHaveCount(0);

  await openSettings(page);
  await expect(settings(page)).toBeVisible();
  await expect(
    settings(page).getByRole("button", { name: /light screen/i })
  ).toBeVisible();
  await expect(
    settings(page).getByRole("switch", { name: "Always show chapter numbers" })
  ).toHaveAttribute("aria-checked", "false");

  await settings(page)
    .getByRole("button", { name: "Back to books", exact: true })
    .click();
  await expect(settings(page)).toHaveCount(0);
  // The tile handed off: the ≡ menu is not left open under Settings.
  await expect(appMenu(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();

  // Escape is the other way out, and the browser's Back a third.
  await openSettings(page);
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
});

test("the browser's Back closes Settings and stays on Books", async ({
  page,
}) => {
  await page.goto("/");
  await openSettings(page);
  await expect(settings(page)).toBeVisible();
  await page.goBack();
  await expect(settings(page)).toHaveCount(0);
  await expect(appMenu(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeVisible();
  // One control in the header: no gear beside the ≡ (#1871).
  await expect(
    page.getByRole("button", { name: "Settings", exact: true })
  ).toHaveCount(0);
});

test("the theme moved: the ≡ menu no longer holds it, Settings does, and it repaints", async ({
  page,
}) => {
  await page.goto("/");
  await menuButton(page).click();
  const menu = appMenu(page);
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("button", { name: /(light|dark) screen/i })
  ).toHaveCount(0);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await resolved(page, await floorOf(page))).toBe(DARK_FLOOR);
  // The menu is still open: take its Settings tile, do not press ≡ again.
  await menu.getByRole("button", { name: "Settings", exact: true }).click();
  await settings(page)
    .getByRole("button", { name: /light screen/i })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await resolved(page, await floorOf(page))).toBe(LIGHT_FLOOR);
  // The row stays open and becomes its own undo.
  await expect(settings(page)).toBeVisible();
  await expect(
    settings(page).getByRole("button", { name: /dark screen/i })
  ).toBeVisible();
});

test("always show chapter numbers: off keeps the name, on shows the number, and it survives a reload", async ({
  page,
}) => {
  await page.goto("/");
  await createBook(page, "Mark");
  await createChapter(page, "The sower");
  const title = page.locator(".books-chapter-title");
  await expect(title).toHaveText("The sower");

  await openSettings(page);
  const row = settings(page).getByRole("switch", {
    name: "Always show chapter numbers",
  });
  await row.click();
  await expect(row).toHaveAttribute("aria-checked", "true");
  await settings(page)
    .getByRole("button", { name: "Back to books", exact: true })
    .click();
  await expect(title).toHaveText("Chapter 1");

  await page.reload();
  // A reload collapses the shelf, so open the book again to see its chapters.
  await page.getByRole("button", { name: /^Mark, / }).click();
  await expect(page.locator(".books-chapter-title")).toHaveText("Chapter 1");
  await openSettings(page);
  await expect(
    settings(page).getByRole("switch", { name: "Always show chapter numbers" })
  ).toHaveAttribute("aria-checked", "true");
  await settings(page)
    .getByRole("switch", { name: "Always show chapter numbers" })
    .click();
  await settings(page)
    .getByRole("button", { name: "Back to books", exact: true })
    .click();
  await expect(page.locator(".books-chapter-title")).toHaveText("The sower");
});

test("even out the volume: off by default, on is stored as 1, and it survives a reload", async ({
  page,
}) => {
  const KEY = "tc-mobile.normalize-on-finished";
  const stored = () => page.evaluate((k) => localStorage.getItem(k), KEY);
  const row = () =>
    settings(page).getByRole("switch", {
      name: "Even out the volume when done",
    });

  await page.goto("/");
  await openSettings(page);
  await expect(row()).toHaveAttribute("aria-checked", "false");
  // Never written until the person chooses.
  expect(await stored()).toBeNull();

  await row().click();
  await expect(row()).toHaveAttribute("aria-checked", "true");
  expect(await stored()).toBe("1");

  await page.reload();
  await openSettings(page);
  await expect(row()).toHaveAttribute("aria-checked", "true");

  await row().click();
  await expect(row()).toHaveAttribute("aria-checked", "false");
  expect(await stored()).toBe("0");
});
