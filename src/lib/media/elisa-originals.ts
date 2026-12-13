export const ELISA_QUADROS_ID = "e5df160e-cf00-46b8-b464-a2dd0ad79a05";

export const ELISA_ORIGINALS = {
  photo: {
    path: "/images/artists/elisa-quadros.png",
    file: "profile.png",
    contentType: "image/png",
  },
  logo: {
    path: "/images/artists/logos/elisa-quadros.webp",
    file: "logo.png",
    contentType: "image/png",
  },
  video: {
    path: "/videos/elisa-quadros.mp4",
    file: "video.mp4",
    contentType: "video/mp4",
  },
  poster: {
    path: "/images/elisa-quadros-poster.webp",
    file: "poster.webp",
    contentType: "image/webp",
  },
} as const;

export function elisaOriginalUrl(asset: keyof typeof ELISA_ORIGINALS): string {
  return `/media/elisa-originais/${asset}`;
}
