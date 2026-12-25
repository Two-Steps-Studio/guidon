"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { insertOrganization } from "@/lib/data/create-workspace";
import { getOptionalCurrentUser } from "@/lib/data/current-user";
import { tr } from "@/lib/i18n/server-errors";

export type CreateOrganizationState = {
  error: string | null;
};

/** Creates an organization from the "Create organization" form and opens it. */
export async function createOrganization(
  _prevState: CreateOrganizationState,
  formData: FormData
): Promise<CreateOrganizationState> {
  const name = formData.get("name");
  const slugInput = formData.get("slug");
  const description = formData.get("description");

  if (typeof name !== "string" || name.trim().length === 0) {
    return { error: await tr("Organization name is required.") };
  }

  const user = await getOptionalCurrentUser();
  if (!user) return { error: await tr("Not authenticated.") };

  const { id, error } = await insertOrganization(
    user.id,
    name.trim(),
    typeof description === "string" && description.trim() ? description.trim() : null,
    typeof slugInput === "string" && slugInput.trim() ? slugInput : name
  );
  if (error !== null) return { error };

  revalidatePath("/organizations");
  redirect(`/organizations/${id}`);
}
