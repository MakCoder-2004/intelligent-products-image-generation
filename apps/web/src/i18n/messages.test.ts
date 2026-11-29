import { expect, it } from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";

type MessageTree = { [key: string]: string | MessageTree };

function messageKeys(messages: MessageTree): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string" ? [key] : messageKeys(value).map((child) => `${key}.${child}`),
  );
}

it("defines the same message keys in Arabic and English", () => {
  expect(messageKeys(ar).sort()).toEqual(messageKeys(en).sort());
});
