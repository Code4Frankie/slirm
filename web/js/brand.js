// Who builds SLIRMS, and how to reach them. Shown in every page's footer. Edit here, nowhere else.
// Source: https://www.frankiecode.org.ng (home and contact pages).
export const FRANKIECODE = {
  name: 'FrankieCode Solutions',
  legalName: 'FrankieCode Solutions Limited',
  rc: '7172739',
  tagline: '...we fix it',
  about: 'IT Solutions, Web & Software Development, Cyber Security, Training and Graphics & Branding.',
  website: 'https://www.frankiecode.org.ng',
  websiteLabel: 'www.frankiecode.org.ng',
  phone: { label: '0802 863 8349', href: 'tel:+2348028638349' },
  whatsapp: { label: '0706 758 4686', number: '2347067584686' },
  email: 'info@frankiecode.org.ng',
  hours: 'Monday to Saturday, 8:00 AM to 6:00 PM',
};

/** A wa.me link that opens a chat with FrankieCode, optionally with a message already typed. */
export const whatsappUrl = (text) => `https://wa.me/${FRANKIECODE.whatsapp.number}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
