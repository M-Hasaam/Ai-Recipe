'use strict';

const mongoose = require('mongoose');
const config = require('./index');
const logger = require('../utils/logger');

/**
 * Establishes a MongoDB connection using Mongoose with connection pooling.
 * Registers event handlers for connection lifecycle events.
 */
async function connectDB() {
  const startedAt = Date.now();
  try {
    logger.event('info', 'db.mongo.connect.start', 'MongoDB connect started', {
      db_name: config.mongodb.dbName,
    });
    await mongoose.connect(config.mongodb.uri, {
      dbName: config.mongodb.dbName,
      ...config.mongodb.options,
    });

    logger.event('info', 'db.mongo.connect.success', 'MongoDB connected', {
      host: mongoose.connection.host,
      db_name: config.mongodb.dbName,
      duration_ms: Date.now() - startedAt,
    });

    mongoose.connection.on('error', (err) => {
      logger.event('error', 'db.mongo.error', 'MongoDB connection error', { error: err.message });
    });

    mongoose.connection.on('disconnected', () => {
      logger.event('warn', 'db.mongo.disconnected', 'MongoDB disconnected');
    });

    mongoose.connection.on('reconnected', () => {
      logger.event('info', 'db.mongo.reconnected', 'MongoDB reconnected');
    });
  } catch (err) {
    logger.event('error', 'db.mongo.connect.fail', 'Failed to connect to MongoDB', {
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
    throw err;
  }
}

/**
 * Gracefully closes the MongoDB connection.
 * Should be called during process shutdown.
 */
async function disconnectDB() {
  const startedAt = Date.now();
  try {
    await mongoose.connection.close();
    logger.event('info', 'db.mongo.disconnect.success', 'MongoDB connection closed', {
      duration_ms: Date.now() - startedAt,
    });
  } catch (err) {
    logger.event('error', 'db.mongo.disconnect.fail', 'Error closing MongoDB connection', {
      duration_ms: Date.now() - startedAt,
      error: err.message,
    });
  }
}

module.exports = { connectDB, disconnectDB };
