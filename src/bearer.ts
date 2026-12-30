/** The token from an `Authorization: Bearer …` header, if there is one. */
export function bearer(header: string | undefined): string | undefined {
  return header?.match(/^Bearer\s+(\S+)$/i)?.[1];
}
