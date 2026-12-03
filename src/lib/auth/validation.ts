export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 128;
export const AUTH_NAME_MAX_LENGTH = 160;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export interface RegistrationInput {
  name: string;
  email: string;
  password: string;
  passwordConfirmation: string;
}

export interface ValidRegistrationInput {
  name: string;
  email: string;
  password: string;
}

export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; message: string };

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validateEmail(value: string): ValidationResult<string> {
  const email = normalizeEmail(value);

  if (email.length > 320 || !EMAIL_PATTERN.test(email)) {
    return { success: false, message: "Informe um e-mail válido." };
  }

  return { success: true, data: email };
}

export const passwordRequirements = [
  {
    label: "Pelo menos 8 caracteres",
    message: "A senha precisa ter pelo menos 8 caracteres.",
    test: (value: string) => value.length >= AUTH_PASSWORD_MIN_LENGTH,
  },
  {
    label: "Pelo menos uma letra",
    message: "A senha deve conter pelo menos uma letra.",
    test: (value: string) => /\p{L}/u.test(value),
  },
  {
    label: "Pelo menos um número",
    message: "A senha deve conter pelo menos um número.",
    test: (value: string) => /\p{Nd}/u.test(value),
  },
  {
    label: "Pelo menos um caractere especial",
    message: "A senha deve conter pelo menos um caractere especial.",
    test: (value: string) => /[\p{P}\p{S}]/u.test(value),
  },
] as const;

export type PasswordFieldError = {
  field: "password" | "passwordConfirmation";
  message: string;
};
type PasswordPairError = { success: false } & PasswordFieldError;
type RegistrationValidation =
  | ValidationResult<ValidRegistrationInput>
  | PasswordPairError;

export function validatePassword(value: string): ValidationResult<string> {
  if (value.length > AUTH_PASSWORD_MAX_LENGTH) {
    return {
      success: false,
      message: "A senha pode ter no máximo 128 caracteres.",
    };
  }
  const unmet = passwordRequirements.find(({ test }) => !test(value));
  if (unmet) return { success: false, message: unmet.message };
  return { success: true, data: value };
}

export function validatePasswordPair(
  value: string,
  confirmation: string,
): { success: true; data: string } | PasswordPairError {
  const result = validatePassword(value);
  if (!result.success) return { ...result, field: "password" };
  if (value !== confirmation) {
    return {
      success: false,
      field: "passwordConfirmation",
      message: "As senhas não coincidem.",
    };
  }
  return result;
}

export function validateRegistrationInput(
  input: RegistrationInput,
): RegistrationValidation {
  const name = input.name.trim().replace(/\s+/gu, " ");

  if (name.length < 2 || name.length > AUTH_NAME_MAX_LENGTH) {
    return {
      success: false,
      message: `Informe um nome entre 2 e ${AUTH_NAME_MAX_LENGTH} caracteres.`,
    };
  }

  const email = validateEmail(input.email);

  if (!email.success) {
    return email;
  }

  const password = validatePasswordPair(
    input.password,
    input.passwordConfirmation,
  );

  if (!password.success) {
    return password;
  }

  return {
    success: true,
    data: { name, email: email.data, password: password.data },
  };
}

export function normalizeInternalRedirect(
  candidate: string | null | undefined,
  fallback = "/minha-conta",
): string {
  const containsControlCharacter = candidate
    ? Array.from(candidate).some((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code <= 31 || code === 127;
      })
    : false;

  if (
    !candidate?.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    containsControlCharacter
  ) {
    return fallback;
  }

  const parsed = new URL(candidate, "https://collab.invalid");

  if (parsed.origin !== "https://collab.invalid") {
    return fallback;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
