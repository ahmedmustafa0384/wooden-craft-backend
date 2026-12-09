const { cloudinary } = require("../db/cloudinaryCongfige");

// uploud image  to  cloudinary
const uploudImgage = async (file) => {
    try {
        if (!file) throw new Error("No file provided");
        const result = await cloudinary.uploader.upload(file.path, {
            folder: "woodenCraft",
            use_filename: true,
        });
        return result;
    } catch {
        console.error("Cloudinary image upload failed");
        throw new Error("Image upload failed");
    }
};
const deleteImage = async (publicId) => {
    try {
        if (!publicId) throw new Error("No public ID provided");
        const result = await cloudinary.uploader.destroy(publicId);
        return result;
    } catch {
        console.error("Cloudinary image deletion failed");
        throw new Error("Image deletion failed");
    }
}
const getImage = async (publicId) => {
    try {
        if (!publicId) throw new Error("No public ID provided");
        const result = await cloudinary.api.resource(publicId);
        return result;
    } catch {
        console.error("Cloudinary image retrieval failed");
        throw new Error("Image retrieval failed");
    }
}
const updateImage = async (file, publicId) => {
    try {
        if (!file) throw new Error("No file provided");
        if (!publicId) throw new Error("No public ID provided");
        const result = await cloudinary.uploader.upload(file.path, {
            folder: "woodenCraft",
            use_filename: true, public_id: publicId,
        });
        return result;
    } catch {
        console.error("Cloudinary image update failed");
        throw new Error("Image update failed");
    }
}
module.exports = {
    uploudImgage,
    deleteImage,
    getImage,
    updateImage
}
