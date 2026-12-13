-- Preserva os papéis de perfil e apresentação. A logo é opcional.
ALTER TYPE "artist_image_role" ADD VALUE 'logo';
--> statement-breakpoint
ALTER TYPE "media_variant_kind" ADD VALUE 'artist_logo';
