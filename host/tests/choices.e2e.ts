// A barcode reader types where the keyboard is: its code in the box of how it is paid pays nothing.
import { expect } from "@playwright/test";

import { button, dialog, menu, openRow, tab } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

test("a code read into a choice of the payment changes nothing", async () => {
  const { app, page } = await launchHost();
  page.setDefaultTimeout(8_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });
  await menu(page, "Kasa");
  await tab(page, /^Bekleyen/);
  await openRow(page, /TL/);
  await button(page, "Ödemeyi al").click();
  const box = dialog(page);
  const method = box.getByRole("combobox").first();
  await expect(method).toHaveText("Nakit");
  await method.click();
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    for (const keyCode of [..."8690000000074", "Enter"]) {
      webContents.sendInputEvent({ type: "keyDown", keyCode });
      if (keyCode !== "Enter")
        webContents.sendInputEvent({ type: "char", keyCode });
      webContents.sendInputEvent({ type: "keyUp", keyCode });
    }
  });
  await page.waitForTimeout(500);
  await expect(box).toBeVisible();
  await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).click();
  await expect(method).toHaveText("Nakit");
  await app.close();
});
