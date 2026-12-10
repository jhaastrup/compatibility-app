// =====================================================================
// Settings. Fill these in after creating your Supabase project
// (Supabase > Project Settings > API). The anon / publishable key is
// meant to be public; the database rules in supabase/schema.sql are
// what keep data safe. Never put the service_role key here.
// =====================================================================

export const CONFIG = {
  APP_NAME: 'Compatible',

  SUPABASE_URL: 'https://eusqkvselacnpfjzptgp.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_agJDxV3qy1rblck893JqkQ_Vp5nDweU',

  // true  -> share links look like https://yoursite.com/q/adejoke
  //          (needs the rewrite in _redirects)
  // false -> share links look like https://yoursite.com/quiz.html?u=adejoke
  PRETTY_LINKS: true,

  // Show "Continue with Google" on the sign-in page. Turn on only after
  // Google is set up in Supabase (Authentication > Sign In / Providers).
  GOOGLE_SIGN_IN: true,

  // Shown in the privacy notice for data requests.
  PRIVACY_CONTACT: 'adejoke@kidsthatcode.co',

  // Tip links (https://...). TIP_URL is the naira link (Bachs) and shows as
  // "Tip in ₦"; TIP_URL_USD is the dollar link (Selar) and shows as "Tip in $".
  // Leave one empty to hide that button; leave both empty to hide every
  // "Support Compatible" link on the site.
  TIP_URL: 'https://checkout.bachs.io/pay/pl_fa44d7ddb975',
  TIP_URL_USD: 'https://selar.com/showlove/compatible',
};
