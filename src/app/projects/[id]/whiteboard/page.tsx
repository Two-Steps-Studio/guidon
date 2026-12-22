import { WhiteboardCanvas } from "@/components/whiteboard/whiteboard-canvas";
import { getTranslations } from "next-intl/server";
import styles from "./whiteboard.module.css";

export default async function WhiteboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const t = await getTranslations("nav");

  return (
    <div className={styles.page}>
      <h1 className="sr-only">{t("whiteboard")}</h1>
      {/* A whiteboard on the wall: white surface in an aluminium frame (a dark board in dark mode, so the page doesn't glare). */}
      <div
        className={`${styles.canvasContainer} overflow-hidden rounded-xl border-[6px] border-zinc-300 bg-[#fdfdfc] shadow-[inset_0_1px_6px_rgb(0_0_0/0.08),0_2px_10px_rgb(0_0_0/0.08)] dark:border-zinc-700 dark:bg-zinc-900`}
      >
        <WhiteboardCanvas projectId={projectId} />
      </div>
    </div>
  );
}
