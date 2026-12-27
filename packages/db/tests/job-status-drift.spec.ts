import { jobStatusEnum } from "@vaz/db/schema";
import { jobStatusSchema } from "@vaz/schemas/jobs";

test("the wire status vocabulary matches the DB enum", () => {
	expect(jobStatusSchema.options).toEqual(jobStatusEnum.enumValues);
});
