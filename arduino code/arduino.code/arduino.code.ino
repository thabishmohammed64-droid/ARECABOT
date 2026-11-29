void setup() {
  // put your setup code here, to run once:

}

void loop() {
  // put your main code here, to run repeatedly:
#include <Servo.h>

// MOTOR DRIVER PINS
#define ENA 5
#define IN1 7
#define IN2 8

#define IN3 9
#define IN4 10
#define ENB 6

// ULTRASONIC SENSOR
#define TRIG 2
#define ECHO 3

// SERVO
#define SERVO_PIN 11

Servo scanner;

int motorSpeed = 200;
int obstacleDistance = 25;

long distance;


// -------- MOTOR CONTROL --------

void moveForward() {

  digitalWrite(IN1, HIGH);
  digitalWrite(IN2, LOW);

  digitalWrite(IN3, HIGH);
  digitalWrite(IN4, LOW);

  analogWrite(ENA, motorSpeed);
  analogWrite(ENB, motorSpeed);
}

void stopMotors() {

  analogWrite(ENA, 0);
  analogWrite(ENB, 0);

  digitalWrite(IN1, LOW);
  digitalWrite(IN2, LOW);

  digitalWrite(IN3, LOW);
  digitalWrite(IN4, LOW);
}

void reverseRobot() {

  digitalWrite(IN1, LOW);
  digitalWrite(IN2, HIGH);

  digitalWrite(IN3, LOW);
  digitalWrite(IN4, HIGH);

  analogWrite(ENA, motorSpeed);
  analogWrite(ENB, motorSpeed);
}

void turnLeft() {

  digitalWrite(IN1, LOW);
  digitalWrite(IN2, HIGH);

  digitalWrite(IN3, HIGH);
  digitalWrite(IN4, LOW);

  analogWrite(ENA, motorSpeed);
  analogWrite(ENB, motorSpeed);
}

void turnRight() {

  digitalWrite(IN1, HIGH);
  digitalWrite(IN2, LOW);

  digitalWrite(IN3, LOW);
  digitalWrite(IN4, HIGH);

  analogWrite(ENA, motorSpeed);
  analogWrite(ENB, motorSpeed);
}


// -------- ULTRASONIC SENSOR --------

long getDistance() {

  long readings[3];

  for (int i = 0; i < 3; i++) {

    digitalWrite(TRIG, LOW);
    delayMicroseconds(3);

    digitalWrite(TRIG, HIGH);
    delayMicroseconds(10);

    digitalWrite(TRIG, LOW);

    long duration = pulseIn(ECHO, HIGH, 30000);

    if (duration == 0) {
      readings[i] = 400;
    }
    else {
      readings[i] = duration * 0.0343 / 2;
    }

    delay(50);
  }

  // Sort readings

  for (int i = 0; i < 2; i++) {

    for (int j = i + 1; j < 3; j++) {

      if (readings[i] > readings[j]) {

        long temp = readings[i];
        readings[i] = readings[j];
        readings[j] = temp;
      }
    }
  }

  return readings[1];
}


// -------- SERVO SCANNING --------

long lookLeft() {

  scanner.write(150);
  delay(500);

  return getDistance();
}

long lookRight() {

  scanner.write(30);
  delay(500);

  return getDistance();
}

void lookForward() {

  scanner.write(90);
  delay(300);
}


// -------- SETUP --------

void setup() {

  Serial.begin(9600);

  pinMode(ENA, OUTPUT);
  pinMode(ENB, OUTPUT);

  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);

  pinMode(IN3, OUTPUT);
  pinMode(IN4, OUTPUT);

  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);

  scanner.attach(SERVO_PIN);

  scanner.write(90);

  stopMotors();

  delay(1000);
}


// -------- MAIN PROGRAM --------

void loop() {

  distance = getDistance();

  Serial.print("Front Distance: ");
  Serial.print(distance);
  Serial.println(" cm");


  if (distance > obstacleDistance) {

    moveForward();

  }

  else {

    stopMotors();
    delay(300);

    reverseRobot();
    delay(300);

    stopMotors();
    delay(300);

    long leftDistance = lookLeft();

    long rightDistance = lookRight();

    lookForward();

    Serial.print("Left Distance: ");
    Serial.println(leftDistance);

    Serial.print("Right Distance: ");
    Serial.println(rightDistance);


    if (leftDistance > rightDistance &&
        leftDistance > obstacleDistance) {

      turnLeft();
      delay(500);

    }

    else if (rightDistance > leftDistance &&
             rightDistance > obstacleDistance) {

      turnRight();
      delay(500);

    }

    else {

      reverseRobot();
      delay(500);

    }

    stopMotors();
    delay(200);
  }
}
}
