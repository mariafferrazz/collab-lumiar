import assert from "node:assert/strict";
import test from "node:test";
import { validatePassword, validatePasswordPair } from "@/lib/auth/validation";

for (const [label, value, expected] of [
  [
    "menos de 8 caracteres",
    "Ab1!cde",
    "A senha precisa ter pelo menos 8 caracteres.",
  ],
  ["sem letras", "1234567!", "A senha deve conter pelo menos uma letra."],
  ["sem números", "abcdefg!", "A senha deve conter pelo menos um número."],
  [
    "sem símbolo",
    "abcdefg1 ",
    "A senha deve conter pelo menos um caractere especial.",
  ],
  [
    "acima de 128 caracteres",
    `${"a".repeat(127)}1!`,
    "A senha pode ter no máximo 128 caracteres.",
  ],
] as const) {
  test(`política de senha rejeita ${label}`, () => {
    assert.deepEqual(validatePassword(value), {
      success: false,
      message: expected,
    });
  });
}

test("aceita senha no limite, maior e com uma única caixa de letras", () => {
  for (const value of [
    "abcd12!@",
    "ÁBCDEF1%",
    "senha-longa-de-teste-9",
    `${"a".repeat(126)}1!`,
  ]) {
    assert.deepEqual(validatePassword(value), { success: true, data: value });
  }
});

test("associa confirmação divergente ao campo correto", () => {
  assert.deepEqual(validatePasswordPair("abcd12!@", "abcd12!#"), {
    success: false,
    field: "passwordConfirmation",
    message: "As senhas não coincidem.",
  });
});
