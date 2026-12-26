import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

/**
 * The start page. Opened from the installed app (start_url /?from=app), the
 * team (admin, member) lands in the Work inbox to braindump a task; everyone
 * else, and the website, goes to /dashboard as before.
 */
export default async function Home({ searchParams }: PageProps<"/">) {
  const { from } = await searchParams;
  if (from === "app") {
    const user = await getCurrentUser();
    if (user.role === "admin" || user.role === "member") redirect("/work/add");
  }
  redirect("/dashboard");
}
