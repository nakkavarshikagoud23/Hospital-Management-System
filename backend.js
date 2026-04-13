const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const AWS = require('aws-sdk');

const app = express();
const PORT = 3000;

app.use(bodyParser.json());

// --- SERVE STATIC FILES ---
// Tries to serve from 'public' folder first, then root
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(__dirname));

// --- DATA STORAGE MODE ---
// Set this to true to use AWS DynamoDB. Set to false to use Local Memory (RAM) for testing.
const USE_AWS = false; 

// --- AWS CONFIGURATION ---
if (USE_AWS) {
    AWS.config.update({
        region: 'us-east-1',
        // WARNING: Replace these with fresh keys. The previous ones were exposed!
        accessKeyId: 'YOUR_ACCESS_KEY', 
        secretAccessKey: 'YOUR_SECRET_KEY'
    });
}




const dynamoDB = USE_AWS ? new AWS.DynamoDB.DocumentClient() : null;
const sns = USE_AWS ? new AWS.SNS() : null;

// Table Names
const USERS_TABLE = 'Care4U_Users';
const APPT_TABLE = 'Care4U_Appointments';
const DOCTORS_TABLE = 'Care4U_Doctors';

// --- LOCAL MEMORY MOCK DB (For testing without AWS) ---
const localDB = {
    users: [],
    doctors: [
        // Default mocked doctor
        { DoctorID: '1', name: 'Dr. Smith', specialization: 'Cardiology', startTime: '09:00', endTime: '17:00' }
    ],
    appointments: []
};

// --- ROUTES ---

app.get('/', (req, res) => {
    // Redirect root to login
    res.redirect('/login.html');
});

// --- AUTH API ---

app.post('/api/signup', async (req, res) => {
    console.log("Signup Request:", req.body); // DEBUG LOG
    const { name, email, phone, password } = req.body;

    if (USE_AWS) {
        const params = {
            TableName: USERS_TABLE,
            Item: { email, name, phone, password, role: 'patient' },
            ConditionExpression: 'attribute_not_exists(email)'
        };
        try {
            await dynamoDB.put(params).promise();
            res.json({ success: true, message: 'User registered successfully' });
        } catch (error) {
            console.error("AWS Signup Error:", error); // DEBUG LOG
            res.status(500).json({ success: false, message: error.message });
        }
    } else {
        // Local Mock Logic
        if (localDB.users.find(u => u.email === email)) {
            return res.json({ success: false, message: 'Email already exists' });
        }
        localDB.users.push({ email, name, phone, password, role: 'patient' });
        res.json({ success: true, message: 'User registered (Local)' });
    }
});

app.post('/api/login', async (req, res) => {
    console.log("Login Request received:", req.body); // DEBUG LOG
    
    try {
        const { role, email, password } = req.body;
        
        // Validation: Prevent crashes if fields are missing
        if (!email || !password) {
            console.log("Login Failed: Missing email or password");
            return res.json({ success: false, message: 'Missing email or password' });
        }

        // Admin Hardcoded Login
        if (role === 'admin' && email === 'admin@care4u.com' && password === 'admin123') {
            console.log("Login Success: Admin");
            return res.json({ success: true });
        }

        if (USE_AWS) {
            const params = { TableName: USERS_TABLE, Key: { email } };
            try {
                const data = await dynamoDB.get(params).promise();
                const user = data.Item;
                if (user && user.password === password && user.role === 'patient') {
                    console.log("Login Success: AWS User found");
                    res.json({ success: true });
                } else {
                    console.log("Login Failed: Invalid credentials (AWS)");
                    res.json({ success: false, message: 'Invalid credentials' });
                }
            } catch (error) {
                console.error("AWS Login Error:", error);
                res.status(500).json({ success: false, message: "DB Error: " + error.message });
            }
        } else {
            // Local Mock Logic
            const user = localDB.users.find(u => u.email === email && u.password === password);
            if (user || (role === 'patient' && email === 'test@test.com' && password === '123')) {
                console.log("Login Success: Local User found");
                res.json({ success: true });
            } else {
                console.log("Login Failed: User not found in Local DB. Did you sign up?");
                res.json({ success: false, message: 'Invalid credentials (Local)' });
            }
        }
    } catch (err) {
        console.error("Login Route Crash:", err);
        res.status(500).json({ success: false, message: "Server Internal Error" });
    }
});

// --- DOCTOR API ---

app.post('/api/doctors', async (req, res) => {
    const { name, specialization, startTime, endTime } = req.body;
    const docItem = { 
        DoctorID: Date.now().toString(),
        name, specialization, startTime, endTime 
    };

    if (USE_AWS) {
        try {
            await dynamoDB.put({ TableName: DOCTORS_TABLE, Item: docItem }).promise();
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ success: false, message: error.message });
        }
    } else {
        localDB.doctors.push(docItem);
        res.json({ success: true, message: 'Doctor added (Local)' });
    }
});

app.get('/api/doctors', async (req, res) => {
    if (USE_AWS) {
        try {
            const data = await dynamoDB.scan({ TableName: DOCTORS_TABLE }).promise();
            res.json(data.Items || []);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    } else {
        res.json(localDB.doctors);
    }
});

// --- APPOINTMENT API ---

app.post('/api/book-appointment', async (req, res) => {
    const { patientName, doctorName, date, time, phone } = req.body;
    const apptItem = {
        AppointmentID: Date.now().toString(),
        PatientName: patientName,
        DoctorName: doctorName,
        Date: date,
        Time: time,
        Phone: phone,
        Status: 'Confirmed',
        Timestamp: new Date().toISOString()
    };

    if (USE_AWS) {
        try {
            await dynamoDB.put({ TableName: APPT_TABLE, Item: apptItem }).promise();
            // Try SNS, but don't crash if it fails
            try {
                await sns.publish({
                    Message: `Confirmed: ${doctorName} on ${date} at ${time}`,
                    PhoneNumber: phone
                }).promise();
            } catch (snsErr) {
                console.log("SNS Warning:", snsErr.message);
            }
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ success: false, message: error.message });
        }
    } else {
        localDB.appointments.push(apptItem);
        res.json({ success: true, message: 'Booked (Local)' });
    }
});

app.get('/api/appointments', async (req, res) => {
    if (USE_AWS) {
        try {
            const data = await dynamoDB.scan({ TableName: APPT_TABLE }).promise();
            res.json(data.Items || []);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    } else {
        res.json(localDB.appointments);
    }
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Running in ${USE_AWS ? 'AWS LIVE' : 'LOCAL MEMORY'} mode.`);
});