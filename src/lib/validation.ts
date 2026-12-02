const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

export const EMAIL_HINT = "Enter a complete address, such as name@example.com.";
export const OPTIONAL_EMAIL_HINT = "Optional. Enter a complete address, such as name@example.com.";
export const EMAIL_ERROR = "Enter a valid email address, such as name@example.com.";
