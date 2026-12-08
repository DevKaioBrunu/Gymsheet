import { App } from "@/components/app";
import { configured } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";
export default function Page() {
  return <App configured={configured()} />;
}
