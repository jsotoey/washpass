import './globals.css';

export const metadata = {
  title: 'WashPass',
  description: 'Plate lookup, memberships and tickets for car washes on Clover',
  manifest: '/manifest.webmanifest',
  // Add to Home Screen on the iPad opens it full screen, like an app
  appleWebApp: { capable: true, title: 'WashPass', statusBarStyle: 'black-translucent' },
  icons: { apple: '/apple-touch-icon.png', icon: '/icon-192.png' },
};

export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#0c2236', viewportFit: 'cover' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
