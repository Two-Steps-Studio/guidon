"use server";

import { revalidatePath } from "next/cache";
import { chatGptConnection, chatGptModels, chooseModel, signOut } from "@/lib/ai/chatgpt/session";
import { getCurrentUser } from "@/lib/data/current-user";

/** For the page that waits while the person signs in in their browser. */
export async function isChatGptConnected(): Promise<boolean> {
  return (await chatGptConnection((await getCurrentUser()).id)) !== null;
}

export async function setChatGptModel(model: string): Promise<void> {
  const user = await getCurrentUser();
  if (!(await chatGptConnection(user.id)) || !(await chatGptModels()).some((entry) => entry.slug === model)) throw new Error("Unknown model.");
  await chooseModel(user.id, model);
  revalidatePath("/", "layout");
}

export async function disconnectChatGpt(): Promise<{ revoked: boolean }> {
  const result = await signOut((await getCurrentUser()).id);
  revalidatePath("/", "layout");
  return result;
}
