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
  PRIVACY_CONTACT: 'support@compatiblequiz.com',

  // Tip links (https://...). There's one tip button: people in Africa get TIP_URL
  // (Bachs; "Tip in ₦" in Nigeria, "Send a tip" elsewhere in Africa), everyone
  // else TIP_URL_USD (Selar; "Tip in $"). See tipChoice() in lib.js. Leave one
  // empty to use the other everywhere; leave both empty to hide every
  // "Support Compatible" link on the site.
  TIP_URL: 'https://checkout.bachs.io/pay/pl_fa44d7ddb975',
  TIP_URL_USD: 'https://selar.com/showlove/compatible',

  // Sponsor slot: one card labelled "Sponsored" on the quiz end screens, the
  // dashboard and the landing page. Set SPONSOR to null to hide it everywhere.
  // It also hides itself after `until`. Links get utm_ tags, so the sponsor's
  // own analytics show which spot sent each visitor (utm_content).
  SPONSOR: {
    title: 'KTC 2027 School Hackathon',
    text: 'Know a secondary school student who loves tech? JSS1–SS2 teams build something that keeps young people safer online, for a ₦1,000,000 prize pool and a laptop for every member of the winning team.',
    cta: 'Register a school',
    note: 'Registration closes 12 March 2027',
    url: 'https://www.kidsthatcode.co/hackathon#register',
    campaign: 'ktc-hackathon-2027',
    until: '2027-03-12T23:59:59+01:00',
  },
};
