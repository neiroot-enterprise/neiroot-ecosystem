import { expect, type Locator } from "@playwright/test";

export async function checkPhoneInput(phone: Locator) {
  await phone.clear();
  await phone.pressSequentially("+");
  await phone.press("Tab");
  await expect(phone).toHaveValue("+");
  await phone.evaluate((input: HTMLInputElement) => input.setSelectionRange(0, 0));
  await phone.pressSequentially("79181234567");
  await expect(phone).toHaveValue("+7 (918) 123-45-67");

  for (const digit of ["7", "8", "9"]) {
    await phone.clear();
    await phone.press(digit);
    await expect(phone).toHaveValue("+7 (" + digit);
    await phone.press("Backspace");
    await expect(phone).toHaveValue("");
  }
  await phone.fill("89181234567");
  await expect(phone).toHaveValue("+7 (918) 123-45-67");
  await phone.clear();
  await phone.pressSequentially("89181234567");
  await expect(phone).toHaveValue("+7 (918) 123-45-67");
  await phone.clear();
  await phone.pressSequentially("+3752");
  await expect(phone).toHaveValue("+375 (2");
  await phone.pressSequentially("91234567");
  await phone.press("Tab");
  await expect(phone).toHaveValue("+375 (29) 123-45-67");
  for (const [digits, display] of [
    ["+998901234567", "+998 (90) 123-45-67"],
    ["+14155550123", "+1 (415) 555-0123"],
    ["+442079460958", "+44 20 7946 0958"],
    ["+4915112345678", "+49 1511 2345678"],
    ["+375291234567", "+375 (29) 123-45-67"],
  ]) {
    await phone.fill(digits);
    await expect(phone).toHaveValue(display);
  }
}
