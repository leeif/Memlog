export const DEFAULT_PRIVILEGED_API_HOST = "127.0.0.1";

export function redactCredentialValue(value: string | undefined): string | undefined {
  return value === undefined ? undefined : "[redacted]";
}
