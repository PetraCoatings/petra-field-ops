import { LogOut } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { buttonClasses } from "@/components/ui/button-styles";
import { SignOutForm } from "@/components/sign-out-form";

export async function SignOutButton() {
  const t = await getTranslations("common");
  return (
    <SignOutForm>
      <button type="submit" className={buttonClasses("secondary", "md")}>
        <LogOut aria-hidden className="size-5" />
        {t("signOut")}
      </button>
    </SignOutForm>
  );
}
