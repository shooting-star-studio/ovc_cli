import Link from "next/link";

export function LogoMark() {
  return <span className="logomark" role="img" aria-label="Omie Version Control" />;
}

export function Logo() {
  return (
    <Link href="/" className="inline-flex text-white">
      <LogoMark />
    </Link>
  );
}
