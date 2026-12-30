/** Choose an option in the app's own Select: its trigger is a button that opens a menu. */
export async function pick(page, trigger, option) {
  await trigger.click();
  await page.getByRole("menuitem", { name: option, exact: true }).click();
  // A closing menu still covers what is under it.
  await page.getByRole("menu").waitFor({ state: "hidden" });
}
