import { cache } from "react";

import { listProjects } from "./repo";

/** The person's projects, read once per request: the panel menu and the page under it share them. */
export const listedProjects = cache(listProjects);
