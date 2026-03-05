const swaggerJsDoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');

const options = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'Chatbot Mock API',
            version: '1.0.0',
            description: 'Express API for chatbot frontend (MySQL backend)',
        },
        servers: [
            {
                url: process.env.BASE_URL || 'http://localhost:5050',
                description: 'Local server',
            },
        ],
    },
    apis: ['./index.js'],
};

const specs = swaggerJsDoc(options);

module.exports = { swaggerUi, specs };
