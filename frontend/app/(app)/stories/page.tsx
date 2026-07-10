import { CircleDashed } from "lucide-react";

import { ComingSoon } from "@/components/ui/coming-soon";

export default function StoriesPage() {
  return (
    <ComingSoon
      icon={CircleDashed}
      title="Stories"
      description="Share updates that disappear after 24 hours. This surface is a placeholder in the clone."
    />
  );
}
