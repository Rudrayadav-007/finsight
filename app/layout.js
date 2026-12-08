import './globals.css';

export const metadata = {
  title: 'FinSight: talk to your bank statement',
  description: 'Demo project: upload a bank statement CSV, see where your money goes, and ask questions in plain English.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
