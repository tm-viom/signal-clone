import { Laptop } from "lucide-react";

import { ComingSoon } from "@/components/ui/coming-soon";

export default function DevicesPage() {
  return (
    <ComingSoon
      icon={Laptop}
      title="Linked devices"
      description="Pair a desktop or tablet by scanning a QR code. Device linking is not implemented in the clone."
    />
  );
}
