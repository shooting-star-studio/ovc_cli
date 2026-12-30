import { Nunito, Recursive } from "next/font/google";

// Fonts of the public pages (log in, sign up): soft rounded Nunito, Recursive for code.
export const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito" });
export const recursive = Recursive({ subsets: ["latin"], axes: ["CASL", "MONO"], variable: "--font-recursive" });
