import type { FastifyReply } from "fastify";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
import type { ContentError } from "./service.ts";

export function sendContentProblem(
	reply: FastifyReply,
	error: ContentError,
): FastifyReply {
	if (error.kind === "not-found") {
		return reply.status(404).type(PROBLEM_JSON).send(problem(404));
	}
	if (error.kind === "unavailable") {
		return reply.status(503).type(PROBLEM_JSON).send(problem(503));
	}
	return reply.status(502).type(PROBLEM_JSON).send(problem(502));
}
