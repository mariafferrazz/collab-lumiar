const artistBrandHeader =
  /^Marca:[ \t]*([^\r\n]+)\r?\nInstagram da marca:[ \t]*@?([A-Za-z0-9._]{1,30})?[ \t]*\r?\n\r?\n/iu;

export function readArtistBiography(biography: string) {
  const header = artistBrandHeader.exec(biography);
  if (header) {
    return {
      brandName: header[1]?.trim(),
      brandInstagramHandle: header[2],
      biography: biography.slice(header[0].length),
    };
  }

  const legacyBrand = /^Marca:[ \t]*([^\r\n]+)(?:\r?\n|$)/iu.exec(biography);
  const brandName = legacyBrand?.[1]?.trim();
  if (legacyBrand && brandName) {
    const body = biography.slice(legacyBrand[0].length).trimStart();
    const instagram =
      /^Instagram da marca:[ \t]*@?([A-Za-z0-9._]{1,30})[ \t]*(?:\r?\n|$)/iu.exec(
        body,
      );

    return {
      brandName,
      brandInstagramHandle: instagram?.[1],
      biography: instagram ? body.slice(instagram[0].length).trimStart() : body,
    };
  }

  const introduction = /^([^\r\n]{2,160}?) nasceu do universo d[ao] /u.exec(
    biography,
  );
  return {
    brandName: introduction?.[1]?.trim(),
    brandInstagramHandle: undefined,
    biography,
  };
}

export function writeArtistBiography(
  brandName: string,
  brandInstagramHandle: string | null,
  biography: string,
): string {
  return `Marca: ${brandName}\nInstagram da marca: ${brandInstagramHandle ?? ""}\n\n${biography}`;
}
