import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRight, Bot, Bug, Check, CheckSquare, Code2, Cpu, FileText, BookOpen, Brain, GitBranch, Globe, MessageSquare, Presentation, Users, type LucideIcon } from "lucide-react";
import { Github } from "@/components/ui/github-icon";
import { hasDirectDatabase } from "@/lib/db/pool";
import { isBillingConfigured } from "@/lib/billing/stripe";
import { PricingSection } from "./pricing-section";
import { SELF_HOSTING_DOCS_URL } from "@/lib/project-links";
import { homepageJsonLd, type FaqItem } from "@/lib/structured-data";
import { SITE_URL } from "@/lib/site-url";
import { publicOpenGraph } from "@/lib/public-open-graph";
import { SiteFooter } from "@/components/layout/site-footer";
import { AnimatedFaq } from "@/components/landing/animated-faq";
import { RevealGroup } from "@/components/landing/reveal-group";
import { ProductScreen } from "@/components/landing/product-screen";
import { HeroLaser } from "@/components/landing/hero-laser";
import { withMonthlyPrice } from "@/lib/billing/public-pricing";
import { loadPublicPlans } from "@/lib/billing/load-public-plans";
import styles from "@/components/landing/landing.module.css";
import { CtaLink } from "@/components/landing/cta-link";

interface FeatureSection {
  icon: LucideIcon;
  key: "taskBoard" | "gameReports" | "whiteboard" | "aiTaskApi" | "decisions" | "knowledgeBase" | "memoryContext" | "roadmap";
}

// Mirrors the in-app nav (src/components/layout/app-sidebar.tsx) so a visitor
// who signs up finds the same icons and names they just read here. Copy
// (title/description/bullets) lives in messages/*.json under
// landing.features.<key>, resolved via getTranslations below. People first:
// what a team uses every day, then what an AI app adds.
const FEATURE_SECTIONS: FeatureSection[] = [
  { icon: CheckSquare, key: "taskBoard" },
  { icon: Bug, key: "gameReports" },
  { icon: Presentation, key: "whiteboard" },
  { icon: FileText, key: "decisions" },
  { icon: BookOpen, key: "knowledgeBase" },
  { icon: Brain, key: "memoryContext" },
  { icon: GitBranch, key: "roadmap" },
  { icon: Cpu, key: "aiTaskApi" },
];

// Plan together -> the why next to the task -> AI when you want it (landing.howItWorks.steps).
const HOW_IT_WORKS_ICONS: LucideIcon[] = [Users, FileText, Bot];

// landing.aiOptions.more, in order: API/webhooks, GitHub, browser agents, built-in chat.
const AI_OPTION_ICONS: LucideIcon[] = [Code2, Github, Globe, MessageSquare];

// This page has no cookies()/headers() calls, so Next statically prerenders
// it - without this, the pricing section's plan data would be baked in at
// build time and never reflect a price changed later via the admin plan
// editor (src/app/admin/organizations/plan-editor.tsx) until the next
// deploy. Revalidating hourly is enough freshness for prices that change
// rarely, without making the whole marketing page dynamic-per-request.
export const revalidate = 3600;

// The Markdown twin agents get at the same URL (src/proxy.ts) is also
// advertised in the head, for clients that look for it there.
export async function generateMetadata(): Promise<Metadata> {
  // Title and description in the visitor's language, like the page itself.
  const t = await getTranslations("landing");
  return {
    title: { absolute: t("metaTitle") },
    description: t("metaDescription"),
    alternates: { canonical: "/", types: { "text/markdown": "/index.md" } },
    openGraph: publicOpenGraph("/"),
  };
}

export default async function Home() {
  const t = await getTranslations("landing");
  const d = await getTranslations("landing.design");
  // Plain text on purpose: the same answers go into the FAQPage JSON-LD.
  const faq = t.raw("faq.items") as FaqItem[];
  // Self-hosted installs have no billing, so no plans and no pricing section -
  // Guidon Cloud prices don't apply to someone's own deployment.
  const { plans, prices } = await loadPublicPlans();

  const links = [
    {href:"#product", label:d("navProduct")},
    {href:"#features", label:d("navFeatures")},
    {href:"#integrations", label:d("navIntegrations")},
    {href:plans.length ? "#pricing" : "#self-hosted", label:plans.length ? d("navPricing") : t("footer.selfHosting")},
  ];

  return (
    <div data-landing className={styles.landing}>
      <HeroLaser />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(homepageJsonLd(SITE_URL, plans.map((plan) => withMonthlyPrice(plan, prices)), FEATURE_SECTIONS.map(({ key }) => ({ title: t(`features.${key}.title`), description: t(`features.${key}.description`) })), faq)).replace(/</g, "\\u003c") }} />
      <a href="#landing-main" className={styles.skip}>{d("skip")}</a>
      <header className={styles.header}>
        <nav className={styles.navigation} aria-label={d("navLabel")}>
          <Link href="/" aria-label="Guidon" className={styles.logo}>
            <Image src="/brand/guidon-wordmark-blue.png" alt="Guidon" width={200} height={74} className="dark:hidden" />
            <Image src="/brand/guidon-wordmark-white.png" alt="Guidon" width={200} height={74} className="hidden dark:block" />
          </Link>
          <div className={styles.navLinks}>{links.map(link=><a key={link.href} href={link.href}>{link.label}</a>)}</div>
          <div className={styles.navActions}><Link className={styles.signIn} href="/auth/login">{t("signIn")}</Link><Link href="/start" className={styles.buttonSmall}>{d("navStart")}</Link></div>
        </nav>
      </header>

      <main id="landing-main" tabIndex={-1}>
        <section data-home-hero className={styles.hero} aria-labelledby="hero-title">
          <RevealGroup className={styles.container}>
            <h1 id="hero-title">{d("heroFirst")}<br/><span>{d("heroSecond")}</span></h1>
            <p className={styles.lead}>{d("heroDescription")}</p>
            <div className={styles.actions}>
              <CtaLink cta="hero-start" href="/start" className={styles.button}>{t("getStarted")}<ArrowRight size={16} aria-hidden /></CtaLink>
              <a href="#product" className={styles.buttonSecondary}>{d("explore")}</a>
            </div>
            <p className={styles.heroNote}>{d("heroNote")}</p>
          </RevealGroup>
        </section>

        <section id="product" className={styles.productSection} aria-labelledby="hero-shot-title">
          <div className={styles.productContainer}>
            <h2 id="hero-shot-title" className="sr-only">{t("heroShotTitle")}</h2>
            <div id="product-preview-frame" className={styles.productFrame}>
              <ProductScreen label={t("exploreProduct")} views={[
                {key:"board",title:t("features.taskBoard.title"),alt:t("features.taskBoard.title")},
                {key:"whiteboard",title:t("features.whiteboard.title"),alt:t("features.whiteboard.title")},
                {key:"gameReports",title:t("features.gameReports.title"),alt:t("features.gameReports.title")},
                {key:"dashboard",title:t("previewDashboard"),alt:t("heroShotAlt")},
                {key:"decisions",title:t("features.decisions.title"),alt:t("features.decisions.title")},
                {key:"roadmap",title:t("features.roadmap.title"),alt:t("features.roadmap.title")},
              ]}/>
            </div>
            <p className={styles.caption}>
              {d("previewNote")}{" "}
              <CtaLink cta="hero-sandbox" prefetch={false} href="/sandbox" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">
                {d("sandbox")}
              </CtaLink>
            </p>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="benefits-title">
          <div className={styles.container}>
            <div className={styles.sectionHeading}>
              
              <h2 id="benefits-title">{d("benefitsTitle")}</h2>
              <p>{d("benefitsDescription")}</p>
            </div>
            <RevealGroup className={styles.benefits}>
              {(t.raw("howItWorks.steps") as {title:string;description:string}[]).map((step,index)=>{
                const Icon=HOW_IT_WORKS_ICONS[index];
                return <div key={step.title}><Icon size={22} aria-hidden/><h3>{step.title}</h3><p>{step.description}</p></div>;
              })}
            </RevealGroup>
          </div>
        </section>

        <section id="features" className={`${styles.section} ${styles.sectionAlt}`} aria-labelledby="features-title">
          <div className={styles.container}>
            <div className={styles.sectionHeading}>
              
              <h2 id="features-title">{d("featuresTitle")}</h2>
              <p>{d("featuresDescription")}</p>
            </div>
            <div className={styles.featurePrimary}>
              <div className={styles.featureCopy}>
                <CheckSquare size={24} aria-hidden/>
                <h3>{t("features.taskBoard.title")}</h3>
                <p>{t("features.taskBoard.description")}</p>
                <ul>{(t.raw("features.taskBoard.bullets") as string[]).map(item=><li key={item}><Check size={14} aria-hidden />{item}</li>)}</ul>
              </div>
              <div className={styles.featureImage}>{["light","dark"].map(theme=><Image key={theme} src={`/landing/board-${theme}.webp`} alt={t("features.taskBoard.title")} width={1600} height={1000} sizes="(min-width: 960px) 650px, 100vw" className={theme==="light"?"dark:hidden":"hidden dark:block"}/>)}</div>
            </div>
            <RevealGroup className={styles.featureGrid}>
              {(["gameReports","whiteboard","decisions","knowledgeBase"] as const).map(key=><article key={key} className={styles.featureCard}>
                <div className={styles.featureCopy}><h3>{t(`features.${key}.title`)}</h3><p>{t(`features.${key}.description`)}</p>{key==="gameReports"&&<Link href="/for/game-bug-reports" className={styles.textLink}>{d("gameReportsLink")}<ArrowRight size={16} aria-hidden/></Link>}</div>
                <div className={styles.featureImage}>{["light","dark"].map(theme=><Image key={theme} src={`/landing/${key}-${theme}.webp`} alt={t(`features.${key}.title`)} width={1600} height={1000} sizes="(min-width: 768px) 540px, 100vw" className={theme==="light"?"dark:hidden":"hidden dark:block"}/>)}</div>
              </article>)}
            </RevealGroup>
            <div className={styles.capabilities}>
              {FEATURE_SECTIONS.filter(feature=>["memoryContext","roadmap","aiTaskApi"].includes(feature.key)).map(({key,icon:Icon})=><div key={key}><Icon size={18} aria-hidden/><div><h3>{t(`features.${key}.title`)}</h3><p>{t(`features.${key}.description`)}</p></div></div>)}
            </div>
          </div>
        </section>

        <section id="integrations" className={styles.section} aria-labelledby="integrations-title">
          <div className={`${styles.container} ${styles.integrationLayout}`}>
            <div className={styles.sectionHeading}>
              
              <h2 id="integrations-title">{d("integrationsTitle")}</h2>
              <p>{t("aiOptions.subtitle")}</p>
              <Link href="/developers" className={styles.textLink}>{d("integrationDocs")}<ArrowRight size={16} aria-hidden/></Link>
            </div>
            <div className={styles.integrationPanel}>
              <div className={styles.apps}><p className={styles.appsTitle}>{t("aiOptions.appsTitle")}</p><ul>{(t.raw("aiOptions.apps") as string[]).map(app=><li key={app}>{app}</li>)}</ul></div>
              {(t.raw("aiOptions.more") as {title:string;description:string}[]).map((option,index)=>{
                const Icon=AI_OPTION_ICONS[index]??Bot;
                return <div key={option.title} className={styles.integrationRow}><Icon size={20} aria-hidden/><div><h3>{option.title}</h3><p>{option.description}</p></div></div>;
              })}
            </div>
          </div>
        </section>

        {plans.length > 0 && <PricingSection plans={plans} prices={prices} checkoutAvailable={!hasDirectDatabase() && isBillingConfigured()} />}

        <section id="self-hosted" className={`${styles.section} ${styles.hosting}`} aria-labelledby="self-host-title">
          <div className={styles.container}><div><h2 id="self-host-title">{t("selfHost.title")}</h2><p>{t("selfHost.description")}</p></div><a href={SELF_HOSTING_DOCS_URL} className={styles.buttonSecondary}>{t("selfHost.guide")}<ArrowRight size={16} aria-hidden/></a></div>
        </section>

        <section id="frequently-asked-questions" className={styles.section} aria-labelledby="faq-title">
          <div className={`${styles.container} ${styles.faqLayout}`}>
            <div className={styles.sectionHeading}><h2 id="faq-title">{t("faq.title")}</h2><Link href="/contact" className={styles.textLink}>{t("footer.contact")}<ArrowRight size={16} aria-hidden/></Link></div>
            <div className={styles.faq}>{faq.map(item=><AnimatedFaq key={item.q} question={item.q} answer={item.a}/>)}</div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.finalCta}`} aria-labelledby="final-title">
          <div className={styles.container}><h2 id="final-title">{d("finalTitle")}</h2><p>{d("finalDescription")}</p><div className={styles.actions}><CtaLink cta="how-start" href="/start" className={styles.button}>{t("getStarted")}<ArrowRight size={16} aria-hidden/></CtaLink><CtaLink cta="hero-sandbox" prefetch={false} href="/sandbox" className={styles.buttonSecondary}>{d("sandbox")}</CtaLink></div></div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
