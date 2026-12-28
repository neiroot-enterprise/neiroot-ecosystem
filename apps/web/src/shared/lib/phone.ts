import { AsYouType } from "libphonenumber-js/min";

export const normalizePhone = (value: string) => value.replace(/[\s()-]/g, "");

export function isCompletePhone(number: string) {
  return number.startsWith("+7") ? /^\+7\d{10}$/.test(number) : /^\+[1-9]\d{7,14}$/.test(number);
}

function grouped(prefix: string, digits: string, area: number, middle = 2) {
  if (!digits) return prefix;
  const rest = digits.slice(area);
  return prefix + " (" + digits.slice(0, area) + (digits.length >= area ? ")" : "")
    + (rest ? " " + rest.slice(0, 3) : "")
    + (rest.length > 3 ? "-" + rest.slice(3, 3 + middle) : "")
    + (rest.length > 3 + middle ? "-" + rest.slice(3 + middle) : "");
}

export function formatPhone(value: string): string {
  const raw = normalizePhone(value);
  if (!raw || !/^\+?\d+$/.test(raw)) return value;
  if (!raw.startsWith("+") || raw.startsWith("+7")) {
    const digits = raw.startsWith("+7") ? raw.slice(2) : /^[78]\d{10}$/.test(raw) ? raw.slice(1) : raw;
    return digits.length <= 10 ? grouped("+7", digits, 3) : raw;
  }
  // Match the CRM mask for fixed group sizes. Other area codes can have variable lengths.
  if (/^\+375(?:[234]|(?:25|29|33|44)\d{0,7})$/.test(raw))
    return grouped("+375", raw.slice(4), 2);
  if (/^\+998\d{1,9}$/.test(raw)) return grouped("+998", raw.slice(4), 2);
  if (/^\+1\d{1,10}$/.test(raw)) return grouped("+1", raw.slice(2), 3, 4);
  const formatted = new AsYouType().input(raw);
  return normalizePhone(formatted) === raw ? formatted : raw;
}

// Keep the original digits so a login such as 89181234567@example.test survives the mask.
const automatic = new WeakMap<HTMLInputElement, { display: string; digits: string }>();

export function phoneInputValue(input: HTMLInputElement, event: InputEvent, allowEmail = false) {
  const value = input.value;
  const previous = automatic.get(input);
  automatic.delete(input);
  const inserted = normalizePhone(event.data ?? "");
  let raw = normalizePhone(value);
  if (previous && value.startsWith(previous.display)) {
    const original = previous.digits + value.slice(previous.display.length);
    if (allowEmail && /[^\d ()-]/.test(original)) return original;
    raw = normalizePhone(original);
  } else if (previous && value.startsWith("+7 (") && !inserted.startsWith("+")) {
    raw = (previous.digits.length === 11 ? previous.digits[0] : "") + normalizePhone(value.slice(4));
    if (event.inputType === "deleteContentBackward" && raw === previous.digits && previous.display.startsWith(value)) {
      raw = raw.slice(0, -1);
    }
    if (!raw) return "";
  } else if (allowEmail && /[a-zа-я@]/i.test(value)) return value;

  // A caret can return before the lone plus. An explicit code replaces the default +7.
  if (/^\d+$/.test(inserted) && raw === inserted + "+") raw = "+" + inserted;
  if (inserted.startsWith("+") && raw === inserted + "+7") raw = inserted;
  if (raw.startsWith("+7+")) raw = raw.slice(2);
  if (/^[78]\d{10}$/.test(inserted) && raw === "+7" + inserted) raw = inserted;

  if (/^\d{1,10}$/.test(raw) || /^[78]\d{10}$/.test(raw)) {
    const display = formatPhone(raw);
    automatic.set(input, { display, digits: raw });
    return display;
  }
  if (event.inputType?.startsWith("delete")) return value;
  return formatPhone(raw);
}
