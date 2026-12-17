import { NextResponse } from "next/server";
import { getCloudAccount, isDesktopLocal, pullAll } from "@/lib/desktop-sync/desktop";

/**
 * Guidon Desktop's local server only, for the app itself
 * (desktop/src-tauri/src/connectivity.rs): GET says whether this computer is
 * linked to a cloud account; POST sends the edits made offline and pulls,
 * before the app goes back to the cloud. No session: the app has none here,
 * the answer is one flag, and a sync is harmless whoever starts it.
 */
async function linked(): Promise<NextResponse> {
  const account = await getCloudAccount();
  return NextResponse.json({ linked: Boolean(account && !account.needs_login) }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  if (!isDesktopLocal()) return new NextResponse("Not found", { status: 404 });
  return linked();
}

export async function POST() {
  if (!isDesktopLocal()) return new NextResponse("Not found", { status: 404 });
  await pullAll().catch((error) => console.error("[desktop-sync]", error));
  return linked();
}
