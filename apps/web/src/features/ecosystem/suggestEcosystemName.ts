// Suggest a name only for simple forms. Never use a login or a surname as a fallback.
export function suggestEcosystemName(firstName?: string) {
  const name = firstName?.trim() ?? "";
  const fallback = "Моя экосистема";
  if (!/^[а-яё]{2,109}$/iu.test(name)) return fallback;

  const normalized = name[0].toUpperCase() + name.slice(1).toLowerCase();
  const stem = normalized.slice(0, -1);
  const exceptions: Record<string, string> = {
    Павел: "Павла", Лев: "Льва", Пётр: "Петра", Петр: "Петра", Любовь: "Любови",
    Игорь: "Игоря",
  };
  let form: string | undefined = exceptions[normalized];
  if (!form) {
    if (/[гкхжчшщ]а$/u.test(normalized)) form = stem + "и";
    else if (/[^аеёиоуыэюя]а$/u.test(normalized)) form = stem + "ы";
    else if (normalized.endsWith("я")) form = stem + "и";
    else if (normalized.endsWith("й")) form = stem + "я";
    else if (/[бвгджзклмнпрстфхцчшщ]$/u.test(normalized)) form = normalized + "а";
  }
  return form ? "Экосистема " + form : fallback;
}
