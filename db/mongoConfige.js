const mongoose = require('mongoose');
const dbConnection = () => {
    return mongoose.connect(process.env.mongoURI, { useNewUrlParser: true, useUnifiedTopology: true })
        .then(() => console.log('MongoDB connected'))
        .catch(err => {
            console.error('MongoDB connection failed.');
            throw err;
        });
};

module.exports = dbConnection;
