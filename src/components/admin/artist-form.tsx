"use client";

import Link from "next/link";
import {
  AdminActionForm,
  AdminCheckboxField,
  AdminFormSection,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/admin-form";
import type { AdminActionState } from "@/lib/admin/types";

type FormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

export interface ArtistFormValues {
  id?: string;
  artisticName?: string;
  biography?: string;
  instagramHandle?: string | null;
  isActive?: boolean;
}

export function ArtistForm({
  action,
  values = {},
}: {
  action: FormAction;
  values?: ArtistFormValues;
}) {
  return (
    <AdminActionForm
      action={action}
      subject={values.artisticName ?? "Novo artista"}
      key={values.id ?? "novo"}
      savedValues={JSON.stringify(values)}
      submitLabel={values.id ? "Salvar alterações" : "Cadastrar artista"}
    >
      {values.id ? <input name="id" type="hidden" value={values.id} /> : null}
      <AdminFormSection
        title="Dados do artista"
        description="Use somente informações públicas autorizadas."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <AdminTextField
            defaultValue={values.artisticName}
            label="Nome artístico ou comercial *"
            maxLength={160}
            name="artisticName"
            required
          />
          <AdminTextField
            defaultValue={values.instagramHandle ?? ""}
            hint="Somente o nome do perfil, sem URL."
            label="Instagram público"
            maxLength={30}
            name="instagramHandle"
            placeholder="lojacollablumiar"
          />
        </div>
        <AdminTextareaField
          defaultValue={values.biography}
          hint="Conteúdo público. Para exibir a marca, inicie a apresentação com Marca: Nome da marca. Na linha seguinte, você pode acrescentar Instagram da marca: @perfil."
          label="Biografia *"
          name="biography"
          required
          rows={8}
        />
        <AdminCheckboxField
          defaultChecked={values.isActive ?? true}
          hint="Artistas inativos saem da vitrine. Os vínculos ficam preservados."
          label="Artista ativo"
          name="isActive"
        />
      </AdminFormSection>
      {values.id && (
        <Link
          className="button-secondary justify-self-start"
          href={`/admin/artistas/${values.id}#imagens`}
        >
          Gerenciar fotografia e logo
        </Link>
      )}
    </AdminActionForm>
  );
}
