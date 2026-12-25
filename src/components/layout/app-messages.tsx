import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { appMessages } from "@/i18n/client-messages";

/**
 * The translations client components inside the app use. The root layout only
 * sends the public subset (src/i18n/client-messages.ts); `admin` adds the
 * admin panel's own.
 */
export async function AppMessages({ admin, children }: { admin?: boolean; children: React.ReactNode }) {
  return <NextIntlClientProvider messages={appMessages(await getMessages(), admin)}>{children}</NextIntlClientProvider>;
}
