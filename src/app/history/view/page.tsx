import { Suspense } from "react";
import { WorkoutView } from "@/components/WorkoutView";

export default function Page() {
  return (
    <Suspense>
      <WorkoutView />
    </Suspense>
  );
}
