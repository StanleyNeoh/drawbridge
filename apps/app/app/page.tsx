"use client";

import { useState } from "react";
import { Workbench } from "@drawbridge/workbench";
import { browserStorage } from "./storage";

export default function App() {
  const [storage] = useState(browserStorage);
  return <Workbench storage={storage} />;
}
