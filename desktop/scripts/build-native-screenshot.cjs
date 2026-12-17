const { main } = require('../../scripts/native-app.cjs');

main([process.argv[2] === 'release' ? 'package' : 'build', 'screenshot-native']);
