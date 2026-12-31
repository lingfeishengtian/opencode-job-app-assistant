import { Rpc } from "@opencode/plugin/rpc";

/**
 * RPC contract between the OpenCode Desktop GUI panel and the server part.
 * The panel calls Server.RpcAsync("autjob", ...) — needs the server-rpc capability.
 */
export const Autjob = Rpc.define({
  id: "autjob",
  methods: {
    panel: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          stats: { type: "object" },
          library: { type: "object" },
          jobs: { type: "array", items: { type: "object" } },
          applications: { type: "array", items: { type: "object" } },
          followups: { type: "array", items: { type: "object" } },
          prefs: { type: "object" },
          updated: { type: "string" },
        },
        required: ["stats", "library", "jobs", "applications", "followups", "prefs", "updated"],
        additionalProperties: false,
      },
    },
    sync_sources: {
      input: {
        type: "object",
        properties: {
          search: { type: "string" },
          limit: { type: "integer" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { result: { type: "string" } },
        required: ["result"],
        additionalProperties: false,
      },
    },
    job_detail: {
      input: {
        type: "object",
        properties: { jobId: { type: "string" } },
        required: ["jobId"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { job: { type: "object" } },
        required: ["job"],
        additionalProperties: false,
      },
    },
    job_action: {
      input: {
        type: "object",
        properties: {
          jobId: { type: "string" },
          action: { type: "string", enum: ["shortlist", "skip", "discover"] },
        },
        required: ["jobId", "action"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { result: { type: "string" } },
        required: ["result"],
        additionalProperties: false,
      },
    },
    app_detail: {
      input: {
        type: "object",
        properties: { appId: { type: "string" } },
        required: ["appId"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { detail: { type: "object" } },
        required: ["detail"],
        additionalProperties: false,
      },
    },
    profile_update: {
      input: {
        type: "object",
        properties: { profile: { type: "object", description: "Full edited candidate_profile object" } },
        required: ["profile"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { result: { type: "string" } },
        required: ["result"],
        additionalProperties: false,
      },
    },
  },
  events: {},
});