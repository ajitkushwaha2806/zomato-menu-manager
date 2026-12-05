import mongoose from "mongoose";

const RestogenieCredentialSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            unique: true,
        },
        username: {
            type: String,
            required: true,
        },
        password: {
            type: String,
            required: true,
        },
        token: {
            type: String,
            default: "",
        },
        cookie: {
            type: String,
            default: "",
        },
    },
    {
        timestamps: true,
    }
);

export default mongoose.models.RestogenieCredential ||
    mongoose.model("RestogenieCredential", RestogenieCredentialSchema);
