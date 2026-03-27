"use client";

import dynamic from "next/dynamic";

const IntelConsoleClient = dynamic(() => import("./intel-console-client"), {
  ssr: false,
});

export default function IntelConsoleShell({ initialSnapshot, initialOpsEvents = [], editCapabilities = {} }) {
  return <IntelConsoleClient initialSnapshot={initialSnapshot} initialOpsEvents={initialOpsEvents} editCapabilities={editCapabilities} />;
}
