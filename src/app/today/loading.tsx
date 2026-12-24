import { AppPageLoading } from "@/components/layout/app-page-loading";
import { SkeletonHeader, SkeletonPage } from "@/components/layout/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <AppPageLoading>
      <SkeletonPage className="max-w-2xl space-y-6">
        <SkeletonHeader className="mb-2" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </SkeletonPage>
    </AppPageLoading>
  );
}
