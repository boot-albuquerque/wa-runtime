'use strict';

module.exports = {
    ...require('./resourceBlocking'),
    ...require('./waPreferences'),
    ...require('./renderSuppression'),
    ...require('./memoryReclaim'),
    ...require('./recycler'),
};
