"use client";

import dynamic from "next/dynamic";

const IntelConsoleClient = dynamic(() => import("./intel-console-client"), {
  ssr: false,
});

export default function IntelConsoleShell({ initialSnapshot }) {
  return <IntelConsoleClient initialSnapshot={initialSnapshot} />;
}
